import {wrapPublicationTraceError} from './publication_trace';
import {assertVkRemoteRelease} from './vk_remote_owner_release.service';
import { isVkPublicationPlatform, vkPublicationAdapterRequired } from './vk_publication_route_contract';
import { isVkRemoteDeliveryReady } from './vk_remote_delivery.client';
import prisma from '../db';
import publisherService from './publisher.service';
import publicationFactService from './publication_fact.service';
import { normalizeTelegramDeliveryPayload } from './telegram_delivery_payload';
import { resolveVkStoryPollFromTask, type VkStoryPoll } from './vk_story_poll';
import { resolveEffectiveChannelConfig } from '../utils/channel.utils';
import { createHash } from 'crypto';
import { visualMetadataFromProvenance } from './visual_asset_binding.service';
import { resolveTask1100StoryFrames, TASK1100_STORY, type TelegramStoryFrame } from './telegram_task1100_story_sequence';

type PublicationTaskArgs = { projectId: number; taskId: number; dryRun?: boolean; idempotencyKey?: string };
type Dependencies = {
    verifyVkRemoteRelease?: typeof assertVkRemoteRelease;
    prisma: any;
    publisher: {
        publishTelegramTaskMtproto(args: { projectId: number; taskId: number; channel: any; text: string; imageUrl?: string }): Promise<any>;
        publishTelegramPersonalStoryMtproto(args: { projectId: number; taskId: number; caption: string; imageUrl: string;
            idempotencyKey: string; mediaMetadata?: { mimeType: 'video/mp4'; width: number; height: number; durationSeconds: number } }): Promise<any>;
        publishTelegramPersonalStorySequenceMtproto?(args: { projectId: number; taskId: number;
            idempotencyKey: string; frames: TelegramStoryFrame[] }): Promise<any>;
        publishVkPersonalStory(args: { projectId: number; taskId: number; channel: any; imageUrl: string; idempotencyKey: string; poll?: VkStoryPoll | null }): Promise<any>;
        publishVkTask(args: { projectId: number; taskId: number; channel: any; text: string; imageUrl?: string; videoUrl?: string; placement?: 'feed' | 'clip'; idempotencyKey: string }): Promise<any>;
    };
    publicationFacts: { record(args: any): Promise<any> };
};

const COMMAND = 'ba_publish_publication_task';
const CLAIM_COMMAND = 'ba_publish_publication_task_claim';
const SYSTEM_ACTOR = 'system:planner-mcp:telegram-publication';
const CLAIMABLE_STATUSES = ['approved', 'ready_for_execution', 'blocked', 'failed'];

function isStoryTask(task: any) {
    return String(task.type || '').toLowerCase().includes('story')
        || String(task.visual_placement || '').toLowerCase() === 'story';
}

function isTelegramStoryTask(task: any) {
    return ['telegram', 'telegram_chat'].includes(task.channel?.type) && (
        String(task.type || '').toLowerCase().includes('story')
        || String(task.visual_placement || '').toLowerCase() === 'story'
    );
}

function isVkPersonalStoryTask(task: any) {
    return task.channel?.type === 'vk' && isStoryTask(task);
}

function resolveApprovedAsset(task: any) {
    if (!task.selected_asset_id && !task.selected_asset) return null;
    const asset = task.selected_asset;
    if (!asset || asset.status !== 'approved' || asset.content_revision !== task.accepted_revision) {
        throw new Error('[APPROVED_VISUAL_REQUIRED] Selected visual must be approved for the accepted content revision');
    }
    const fileUrl = typeof asset.file_url === 'string' ? asset.file_url.trim() : '';
    let parsed: URL;
    try { parsed = new URL(fileUrl); } catch {
        throw new Error('[APPROVED_VISUAL_NOT_SERVER_RESOLVABLE] Approved visual must use a durable HTTPS URL');
    }
    if (parsed.protocol !== 'https:') {
        throw new Error('[APPROVED_VISUAL_NOT_SERVER_RESOLVABLE] Approved visual must use a durable HTTPS URL');
    }
    if (['localhost', '0.0.0.0', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase())) {
        throw new Error('[APPROVED_VISUAL_NOT_SERVER_RESOLVABLE] Approved visual URL cannot target a local host');
    }
    return { ...asset, file_url: parsed.toString() };
}

function selectedAssetSha256(asset: any) {
    const provenance = asset?.provenance && typeof asset.provenance === 'object' ? asset.provenance : {};
    const storage = provenance.planner_storage && typeof provenance.planner_storage === 'object'
        ? provenance.planner_storage : {};
    return storage.sha256 || provenance.sha256 || null;
}

function isExactTask1099Asset(asset: any) {
    const provenance = asset?.provenance && typeof asset.provenance === 'object' ? asset.provenance : {};
    const qa = asset?.qa_report && typeof asset.qa_report === 'object' ? asset.qa_report : {};
    return asset?.id === 134 && asset?.decision_id === 277 && asset?.placement === 'story'
        && typeof asset?.file_url === 'string' && asset.file_url.endsWith('.mp4')
        && provenance.sha256 === 'ab299952f375cef3346c9a43dc529db1a74ac281dc16f290ab8de0b6cb796c6c'
        && provenance.source_task_id === 1098 && provenance.source_asset_id === 133
        && provenance.source_publication_fact_id === 442 && provenance.personal_story_route === true
        && provenance.prohibited_render_job === '6474ed84-5a6a-494d-a06c-7183e9ace9bb'
        && String(provenance.owner_uat || '').includes('Прекрасно, можно публиковать')
        && qa.verdict === 'PASS' && qa.full_decode === 'PASS'
        && qa.camera_voice_match === 'accepted by owner';
}

function extractVkConfig(channel: any) {
    const top = resolveEffectiveChannelConfig('vk', channel?.config);
    const raw = top.raw_account && typeof top.raw_account === 'object' ? top.raw_account : {};
    return {
        vkId: raw.vk_id ?? top.vk_id ?? null,
        communityToken: raw.publish_access_token ?? raw.api_key ?? top.publish_access_token ?? top.api_key ?? null,
        userToken: raw.user_access_token ?? top.user_access_token ?? null,
        oauthToken: raw.vk_oauth_access_token ?? top.vk_oauth_access_token ?? null,
        refreshToken: raw.vk_refresh_token ?? top.vk_refresh_token ?? null,
        deviceId: raw.vk_device_id ?? top.vk_device_id ?? null,
        oauthTokenProfile: raw.oauth_token_profile ?? top.oauth_token_profile ?? null,
        oauthUserId: raw.oauth_user_id ?? top.oauth_user_id ?? null
    };
}

function prepareTaskPayload(task: any, allowUnsupportedDryRun = false) {
    const channelType = task.channel?.type;
    const isVkVideo = channelType === 'vk' && visualMetadataFromProvenance(task.selected_asset?.provenance).mime_type === 'video/mp4';
    const isVkClip = channelType === 'vk' && task.visual_placement === 'clip';
    const remoteVkClipReady = isVkClip && isVkRemoteDeliveryReady(task.project_id, task.channel?.config);
    const isTelegramVideo = ['telegram', 'telegram_chat'].includes(channelType) && !isTelegramStoryTask(task) && visualMetadataFromProvenance(task.selected_asset?.provenance).mime_type === 'video/mp4';
    const directSupported = ['telegram', 'vk'].includes(channelType) && (!isVkVideo || remoteVkClipReady);
    if (isVkVideo && !remoteVkClipReady && !allowUnsupportedDryRun) {
        throw new Error('[VK_NATIVE_VIDEO_ADAPTER_UNSUPPORTED] Native video transport is not enabled; do not use the photo adapter');
    }
    if (!directSupported && !allowUnsupportedDryRun) {
        throw new Error('[SUPPORTED_PUBLICATION_TASK_REQUIRED] Task must target Telegram or VK');
    }
    if (!task.accepted_revision || task.accepted_revision !== task.content_revision || task.text_state !== 'accepted') {
        throw new Error('[ACCEPTED_REVISION_REQUIRED] Publication requires the current accepted text revision');
    }
    let connectorReady = directSupported;
    let connectorReason: string | null = isVkVideo && !remoteVkClipReady ? 'vk_native_video_adapter_unsupported' : null;
    const isTelegramStory = isTelegramStoryTask(task);
    const isVkPersonalStory = isVkPersonalStoryTask(task);
    const isStory = isTelegramStory || isVkPersonalStory;
    if (channelType === 'vk' && !isVkVideo) {
        const config = extractVkConfig(task.channel);
        const hasSelectedVisual = Boolean(task.selected_asset_id || task.selected_asset);
        const hasStoryToken = Boolean(config.userToken || (
            config.oauthTokenProfile === 'server_refreshed'
            && config.oauthToken
            && config.refreshToken
            && config.deviceId
        ));
        const remoteVkReady = !isVkPersonalStory && isVkRemoteDeliveryReady(task.project_id, task.channel?.config);
        if (isVkPersonalStory && (!hasStoryToken || !config.oauthUserId)) {
            connectorReady = false;
            connectorReason = isVkPersonalStory ? 'vk_personal_oauth_identity_missing' : 'vk_credentials_missing';
            if (!allowUnsupportedDryRun) {
                throw new Error('[VK_PERSONAL_STORY_CONNECTOR_NOT_READY] Personal VK story requires a server-refreshed VK ID connection and verified profile ID');
            }
        } else if (!isVkPersonalStory && !remoteVkReady && (!config.vkId || !config.communityToken)) {
            connectorReady = false;
            connectorReason = 'vk_credentials_missing';
            if (!allowUnsupportedDryRun) {
                throw new Error('[VK_CONNECTOR_NOT_READY] VK channel requires vk_id and a community publication token');
            }
        } else if (!isVkPersonalStory && !remoteVkReady && hasSelectedVisual && !config.userToken) {
            connectorReady = false;
            connectorReason = 'vk_user_media_token_missing';
            if (!allowUnsupportedDryRun) {
                throw new Error('[VK_MEDIA_CONNECTOR_NOT_READY] VK image upload requires a classic user access token');
            }
        }
    }
    const selectedAsset = resolveApprovedAsset(task);
    const nativePoll = isVkPersonalStory ? resolveVkStoryPollFromTask(task) : null;
    if (isStory && !selectedAsset) {
        throw new Error(isVkPersonalStory
            ? '[VK_STORY_MEDIA_REQUIRED] A personal VK story requires an approved image'
            : '[TELEGRAM_STORY_MEDIA_REQUIRED] A personal Telegram story requires an approved image');
    }
    if (task.visual_state === 'APPROVED' && !selectedAsset) {
        throw new Error('[APPROVED_VISUAL_REQUIRED] Approved visual state requires a selected asset');
    }
    const text = typeof task.draft_text === 'string' ? task.draft_text.trim() : '';
    if (channelType === 'vk' && !isVkPersonalStory && !text) throw new Error('[VK_TEXT_REQUIRED] VK publication text must not be empty');
    const storyFrames = isTelegramStory ? resolveTask1100StoryFrames(task) : null;
    const payload = storyFrames
        ? { text: '', imageUrl: null, videoUrl: null, placement: 'feed' as const }
        : channelType === 'telegram'
        ? { ...normalizeTelegramDeliveryPayload({ text, imageUrl: selectedAsset?.file_url }), videoUrl: null, placement: 'feed' as const }
        : remoteVkClipReady
        ? { text, imageUrl: null, videoUrl: selectedAsset?.file_url || null, placement: 'clip' as const }
        : { text: isVkPersonalStory ? '' : text, imageUrl: isVkVideo ? null : selectedAsset?.file_url || null, videoUrl: null, placement: 'feed' as const };
    return {
        channelType, payload, selectedAsset, directSupported, connectorReady, connectorReason,
        isStory, isTelegramStory, isVkPersonalStory, isVkVideo, isTelegramVideo, nativePoll, storyFrames
    };
}

/** Existing non-remote classification; remote delivery is selected independently below. */
function resolveNonRemoteTaskDelivery(task: {id: number; channel?: {type?: string} | null},
    isTelegramStory: boolean, isVkPersonalStory: boolean): string | null {
    const delivery = isTelegramStory
            ? task.id === TASK1100_STORY.id ? 'mtproto_personal_story_sequence' : 'mtproto_personal_story'
            : isVkPersonalStory ? 'vk_api_personal_story'
            : task.channel?.type === 'telegram' ? 'mtproto' : task.channel?.type === 'vk' ? 'vk_api' : null;
    return delivery;
}

export class TelegramTaskPublicationService {
    constructor(private readonly dependencies: Dependencies) {}

    async execute(args: PublicationTaskArgs) {
        const { prisma: db, publisher, publicationFacts } = this.dependencies;
        const verifyVkRemoteRelease = this.dependencies.verifyVkRemoteRelease ?? assertVkRemoteRelease;
        const idempotencyKey = args.idempotencyKey?.trim() || null;
        if (!args.dryRun && !idempotencyKey) {
            throw new Error('[IDEMPOTENCY_KEY_REQUIRED] Live task publication requires idempotencyKey');
        }
        if (idempotencyKey) {
            const cached = await db.workflowEvent.findUnique({
                where: { project_id_actor_id_command_idempotency_key: {
                    project_id: args.projectId, actor_id: SYSTEM_ACTOR, command: COMMAND, idempotency_key: idempotencyKey
                } }
            });
            if (cached?.after_state) {
                if (cached.content_item_id !== args.taskId) {
                    throw new Error('[IDEMPOTENCY_KEY_CONFLICT] idempotencyKey belongs to another publication task');
                }
                return { ...(cached.after_state as any), replayed: true };
            }
        }

        const task = await db.contentItem.findFirst({
            where: { id: args.taskId, project_id: args.projectId },
            include: { channel: true, selected_asset: true, image_assets: true, publication_fact: true }
        });
        if (!task) throw new Error('[PUBLICATION_TASK_NOT_FOUND] Publication task was not found in the project');
        if (task.publication_mode === 'approval_required') {
            throw new Error('[OWNER_RELEASE_REQUIRED] Accepted content is not authorization to publish this task');
        }
        const vkRemoteFeed = task.channel?.type === 'vk' && ['feed', 'clip'].includes(task.visual_placement);
        if (task.publication_mode === 'owner_released' && vkRemoteFeed) {
            await db.$transaction(async (tx: import('@prisma/client').Prisma.TransactionClient) => { await verifyVkRemoteRelease(tx, task, args.projectId); }, { isolationLevel: 'Serializable' });
        } else if (task.publication_mode === 'owner_released') {
            const releaseCommand = task.id === 1099
                ? 'ba_release_telegram_task1099_personal_story'
                : 'ba_release_approved_telegram_task';
            const release = await db.workflowEvent.findFirst({ where: {
                project_id: args.projectId, content_item_id: task.id,
                command: releaseCommand
            }, orderBy: { id: 'desc' } });
            const proof = release?.after_state as any;
            const bodyHash = createHash('sha256').update(task.draft_text || '').digest('hex');
            if (!proof || proof.task_id !== task.id || proof.channel_id !== task.channel_id
                || proof.content_revision !== task.content_revision
                || proof.accepted_revision !== task.accepted_revision
                || proof.schedule_at !== task.schedule_at?.toISOString()
                || proof.body_sha256 !== bodyHash
                || (task.visual_placement === 'story'
                    ? proof.placement !== task.visual_placement
                        || (proof.selected_asset_id !== task.selected_asset_id
                            && !(proof.selected_asset_id === undefined
                                && task.publication_fact?.outcome === 'published'
                                && (task.publication_fact.public_url || task.publication_fact.provider_object_id)))
                    : proof.placement && proof.placement !== task.visual_placement)
                || (task.id === 1099 && (proof.selected_asset_id !== 134
                    || proof.asset_sha256 !== selectedAssetSha256(task.selected_asset)
                    || proof.telegram_account_id !== 2 || proof.source_story_task_id !== 986
                    || proof.source_story_fact_id !== 363 || !isExactTask1099Asset(task.selected_asset)))
                || proof.publication_mode !== 'owner_released') {
                throw new Error('[OWNER_RELEASE_PROOF_MISMATCH] Exact audited owner release is required');
            }
            if (task.id === 1099) {
                const accounts = await db.telegramAccount.findMany({ where: {
                    project_id: 10, is_active: true
                }, orderBy: { id: 'asc' }, select: { id: true } });
                if (accounts.length !== 1 || accounts[0].id !== 2) {
                    throw new Error('[TELEGRAM_PERSONAL_STORY_SESSION_BINDING_MISMATCH]');
                }
            }
        }
        const isTelegramStory = isTelegramStoryTask(task);
        const isVkPersonalStory = isVkPersonalStoryTask(task);
        const isStory = isTelegramStory || isVkPersonalStory;
        const remoteVkReady = !isVkPersonalStory && isVkRemoteDeliveryReady(args.projectId, task.channel?.config);
        const delivery = remoteVkReady && task.channel?.type === 'vk'
            ? 'vk_remote_adapter' : resolveNonRemoteTaskDelivery(task, isTelegramStory, isVkPersonalStory);
        if (task.publication_fact?.outcome === 'published'
            && (task.publication_fact.public_url || task.publication_fact.provider_object_id)) {
            return {
                mode: 'published', task_id: task.id,
                published_link: task.publication_fact.public_url || task.published_link || null,
                external_id: task.publication_fact.provider_object_id || task.telegram_message_id || null,
                delivery_method: delivery, replayed: true
            };
        }

        if (isVkPublicationPlatform(task.channel?.type) && !remoteVkReady) return {
            mode: args.dryRun ? 'dry_run' : 'blocked', project_id: args.projectId, task_id: task.id,
            success: false, blocked: true, provider_execution: 'blocked', reason: 'vk_adapter_required',
            route_executable: false, direct_execution_supported: false, connector_ready: null, adapter_readiness: 'NOT_CHECKED',
            adapter_requirement: vkPublicationAdapterRequired()
        };

        const prepared = prepareTaskPayload(task, args.dryRun === true);
        const routeAuthorized = task.publication_mode === 'connector_auto'
            || (vkRemoteFeed && remoteVkReady && task.publication_mode === 'owner_released')
            || (prepared.channelType === 'telegram' && !prepared.isStory && task.publication_mode === 'owner_released')
            || (prepared.isTelegramStory && task.publication_mode === 'owner_released')
            || (prepared.isStory && task.publication_mode === 'browser_required');
        const { payload, selectedAsset } = prepared;
        const preview = {
            text: payload.text,
            image_url: prepared.isTelegramVideo ? null : payload.imageUrl,
            has_image: prepared.isTelegramVideo ? false : Boolean(payload.imageUrl), ...(prepared.isTelegramVideo ? { video_url: payload.imageUrl, has_video: true } : {}),
            ...(prepared.storyFrames ? { story_frames: prepared.storyFrames.map(frame => ({
                order: frame.order, asset_id: frame.assetId, image_url: frame.imageUrl,
                checksum_sha256: frame.checksumSha256,
                ...(frame.nativeLink ? { native_link: frame.nativeLink } : {})
            })) } : {}),
            ...(prepared.isVkVideo ? { video_url: selectedAsset?.file_url, has_video: true } : {}),
            ...(prepared.nativePoll ? { native_poll: prepared.nativePoll } : {})
        };
        if (args.dryRun) {
            const routeExecutable = routeAuthorized && prepared.directSupported && prepared.connectorReady
                && (CLAIMABLE_STATUSES.includes(task.status)
                    || (prepared.isStory && task.status === 'browser_required'));
            const routeBlocker = task.status === 'publishing'
                ? 'PUBLICATION_ATTEMPT_UNCERTAIN'
                : !prepared.directSupported || !prepared.connectorReady
                    ? 'PUBLICATION_CONNECTOR_NOT_READY'
                : 'PUBLICATION_ROUTE_NOT_EXECUTABLE';
            return {
                mode: 'dry_run', task_id: task.id, project_id: args.projectId, channel_id: task.channel.id,
                accepted_revision: task.accepted_revision, selected_asset_id: selectedAsset?.id || null,
                delivery: delivery || 'validated_handoff',
                route_executable: routeExecutable,
                ...(!routeExecutable ? { route_blocker: routeBlocker } : {}),
                ...(prepared.isStory ? { target: 'personal_profile' } : {}),
                direct_execution_supported: prepared.directSupported,
                connector_ready: prepared.connectorReady,
                connector_reason: prepared.connectorReason,
                payload_preview: preview
            };
        }

        const owner = await db.projectMember.findFirst({ where: { project_id: args.projectId, role: 'owner' }, orderBy: { id: 'asc' } });
        if (!owner) throw new Error('[PROJECT_OWNER_REQUIRED] Project has no owner for publication confirmation');
        if (task.status === 'publishing') throw new Error('[PUBLICATION_ATTEMPT_UNCERTAIN] Task already has an unresolved provider attempt');
        if (!routeAuthorized) {
            throw new Error('[PUBLICATION_ROUTE_NOT_EXECUTABLE] Task has no connector execution authorization');
        }
        if (task.status === 'browser_required' && !prepared.isStory) {
            throw new Error('[PUBLICATION_ROUTE_NOT_EXECUTABLE] Browser-required tasks cannot use this direct publication route');
        }
        if (task.publication_mode === 'owner_released' && task.schedule_at
            && new Date(task.schedule_at).getTime() > Date.now()) {
            throw new Error('[PUBLICATION_NOT_DUE] Owner-released task is scheduled for the future');
        }
        const claimableStatuses = prepared.isStory ? [...CLAIMABLE_STATUSES, 'browser_required'] : CLAIMABLE_STATUSES;
        const startedAt = new Date().toISOString();
        const claimed = await db.$transaction(async (tx: any) => {
            if (vkRemoteFeed && task.publication_mode === 'owner_released') await verifyVkRemoteRelease(tx, task, args.projectId);
            const result = await tx.contentItem.updateMany({
                where: {
                    id: task.id, project_id: args.projectId, status: { in: claimableStatuses },
                    content_revision: task.content_revision, accepted_revision: task.accepted_revision,
                    selected_asset_id: task.selected_asset_id,
                    visual_placement: task.visual_placement, type: task.type, draft_text: task.draft_text,
                    publication_mode: task.publication_mode
                },
                data: {
                    status: 'publishing', publication_mode: task.publication_mode === 'owner_released'
                        ? 'owner_released' : 'connector_auto',
                    quality_report: {
                        ...((task.quality_report as any) || {}),
                        publication_task_delivery: {
                            state: 'provider_call_started', channel_type: prepared.channelType, delivery,
                            idempotency_key: idempotencyKey, accepted_revision: task.accepted_revision,
                            selected_asset_id: selectedAsset?.id || null, started_at: startedAt
                        }
                    }
                }
            });
            if (result.count === 1) {
                await tx.workflowEvent.create({ data: {
                    project_id: args.projectId, content_item_id: task.id, actor_id: SYSTEM_ACTOR,
                    command: CLAIM_COMMAND, idempotency_key: idempotencyKey,
                    before_state: { status: task.status, publication_mode: task.publication_mode || null },
                    after_state: {
                        status: 'publishing', delivery_method: delivery,
                        target: prepared.isStory ? 'personal_profile' : 'configured_channel', started_at: startedAt
                    }
                } });
            }
            return result;
        }, vkRemoteFeed ? { isolationLevel: 'Serializable' } : undefined);
        if (claimed.count !== 1) {
            const latest = await db.contentItem.findFirst({
                where: { id: task.id, project_id: args.projectId }, select: { status: true }
            });
            if (latest?.status === 'publishing') {
                throw new Error('[PUBLICATION_ALREADY_CLAIMED] Another publication attempt claimed this task');
            }
            throw new Error('[PUBLICATION_STATE_CHANGED] Publication task changed before it could be claimed');
        }

        let providerResult: any;
        try {
            if (prepared.channelType === 'vk' && remoteVkReady && !prepared.isVkPersonalStory) {
                providerResult = await publisher.publishVkTask({
                    projectId: args.projectId, taskId: task.id, channel: task.channel,
                    text: payload.text, imageUrl: payload.imageUrl || undefined,
                    videoUrl: payload.videoUrl || undefined, placement: payload.placement,
                    idempotencyKey: idempotencyKey!
                });
            } else {
            providerResult = prepared.storyFrames
                ? await (publisher.publishTelegramPersonalStorySequenceMtproto
                    ? publisher.publishTelegramPersonalStorySequenceMtproto({
                        projectId: args.projectId, taskId: task.id,
                        idempotencyKey: idempotencyKey!, frames: prepared.storyFrames
                    })
                    : Promise.reject(new Error('[TELEGRAM_STORY_SEQUENCE_ADAPTER_UNAVAILABLE]')))
                : prepared.isTelegramStory
                ? await publisher.publishTelegramPersonalStoryMtproto({
                    projectId: args.projectId, taskId: task.id,
                    caption: payload.text, imageUrl: payload.imageUrl!, idempotencyKey: idempotencyKey!,
                    ...(task.id === 1099 ? { mediaMetadata: { mimeType: 'video/mp4' as const,
                        width: 1080, height: 1920, durationSeconds: 42.033008 } } : {})
                })
                : prepared.isVkPersonalStory ? await publisher.publishVkPersonalStory({
                    projectId: args.projectId, taskId: task.id, channel: task.channel,
                    imageUrl: payload.imageUrl!, idempotencyKey: idempotencyKey!,
                    ...(prepared.nativePoll ? { poll: prepared.nativePoll } : {})
                })
                : prepared.channelType === 'telegram' ? await publisher.publishTelegramTaskMtproto({
                    projectId: args.projectId, taskId: task.id, channel: task.channel,
                    text: payload.text, imageUrl: payload.imageUrl || undefined
                })
                : await publisher.publishVkTask({
                    projectId: args.projectId, taskId: task.id, channel: task.channel,
                    text: payload.text, imageUrl: payload.imageUrl || undefined, idempotencyKey: idempotencyKey!
                });
            }
        } catch (error: any) {
            await this.markUncertain(db, task, prepared.channelType, delivery, idempotencyKey, error?.message || error);
            const code = prepared.channelType === 'telegram' ? 'TELEGRAM_PUBLICATION_UNCERTAIN' : 'VK_PUBLICATION_UNCERTAIN';
            throw wrapPublicationTraceError(`[${code}] ${error?.message || error || 'Provider result is unknown'}`,error);
        }

        const publishedLink = providerResult.publishedLink || null;
        const telegramStoryIds = prepared.storyFrames && Array.isArray(providerResult.metrics?.telegram_story_ids)
            ? providerResult.metrics.telegram_story_ids.filter((id: unknown) => Number.isSafeInteger(Number(id)) && Number(id) > 0).map(Number)
            : [];
        const telegramMessageId = prepared.channelType === 'telegram'
            ? prepared.isTelegramStory
                ? prepared.storyFrames ? telegramStoryIds.length === 3 ? telegramStoryIds.join(',') : null
                    : providerResult.metrics?.telegram_story_id || null
                : providerResult.metrics?.telegram_message_id || null
            : null;
        const vkOwnerId = prepared.channelType === 'vk' ? String(providerResult.metrics?.vk_owner_id || '') : '';
        const vkPostId = prepared.channelType === 'vk' ? String(providerResult.metrics?.vk_post_id || '') : '';
        const vkStoryOwnerId = prepared.isVkPersonalStory ? String(providerResult.metrics?.vk_story_owner_id || '') : '';
        const vkStoryId = prepared.isVkPersonalStory ? String(providerResult.metrics?.vk_story_id || '') : '';
        const vkObjectId = prepared.channelType === 'vk' ? String(providerResult.metrics?.vk_object_id || '') : '';
        const externalId = prepared.channelType === 'telegram'
            ? telegramMessageId
            : prepared.isVkPersonalStory
                ? /^\d+$/.test(vkStoryOwnerId) && /^\d+$/.test(vkStoryId) ? `story${vkStoryOwnerId}_${vkStoryId}` : null
                : /^clip-\d+_\d+$/.test(vkObjectId)
                    ? vkObjectId
                    : /^-\d+$/.test(vkOwnerId) && /^\d+$/.test(vkPostId) ? `wall${vkOwnerId}_${vkPostId}` : null;
        const expectedVkLink = prepared.channelType === 'vk' && externalId
            ? `https://vk.com/${externalId}`
            : null;
        const evidenceRef = providerResult.evidenceRef || publishedLink || null;
        if (!externalId || (!prepared.isStory && !publishedLink) || (prepared.isStory && !evidenceRef)
            || (task.id === 1099 && !publishedLink) || (expectedVkLink && publishedLink !== expectedVkLink)) {
            await this.markUncertain(db, task, prepared.channelType, delivery, idempotencyKey, 'Provider did not confirm object identity and readback evidence');
            const code = prepared.channelType === 'telegram' ? 'TELEGRAM_PUBLICATION_UNCERTAIN' : 'VK_PUBLICATION_UNCERTAIN';
            throw new Error(`[${code}] Provider did not confirm both object ID and permalink`);
        }

        const result = {
            mode: 'published', task_id: task.id, project_id: args.projectId, channel_id: task.channel.id,
            accepted_revision: task.accepted_revision, selected_asset_id: selectedAsset?.id || null,
            published_link: publishedLink, external_id: externalId, delivery_method: delivery
        };
        await publicationFacts.record({
            projectId: args.projectId, taskId: task.id, actorId: `user:${owner.user_id}`,
            artifactKind: prepared.isStory ? 'story' : 'post', outcome: 'published', publishedAt: new Date().toISOString(),
            publicUrl: publishedLink, providerObjectId: String(externalId), confirmationMode: 'automatic',
            evidence: { type: 'api', ref: evidenceRef },
            correctionReason: task.publication_fact
                ? `Provider-confirmed ${prepared.channelType} publication supersedes prior ${task.publication_fact.outcome || 'unconfirmed'} outcome`
                : undefined,
            note: `Published from the canonical publication task via ${delivery}`
        });
        await db.$transaction(async (tx: any) => {
            await tx.contentItem.update({
                where: { id: task.id },
                data: {
                    status: 'published', publication_mode: task.publication_mode === 'owner_released'
                        ? 'owner_released' : 'connector_auto', published_link: publishedLink,
                    telegram_message_id: prepared.isStory ? null : telegramMessageId || undefined,
                    quality_report: {
                        ...((task.quality_report as any) || {}),
                        publication_task_delivery: {
                            state: 'provider_confirmed', channel_type: prepared.channelType, delivery,
                            idempotency_key: idempotencyKey, provider_object_id: externalId,
                            permalink: publishedLink, completed_at: new Date().toISOString()
                        }
                    },
                    metrics: { ...((task.metrics as any) || {}), ...(providerResult.metrics || {}), last_execution_at: new Date().toISOString() }
                }
            });
            await tx.workflowEvent.create({ data: {
                project_id: args.projectId, content_item_id: task.id, actor_id: SYSTEM_ACTOR,
                command: COMMAND, idempotency_key: idempotencyKey,
                before_state: { status: task.status, publication_fact_outcome: task.publication_fact?.outcome || null },
                after_state: result
            } });
        });
        return result;
    }

    private async markUncertain(db: any, task: any, channelType: string, delivery: string | null, idempotencyKey: string | null, error: unknown) {
        await db.contentItem.update({
            where: { id: task.id },
            data: {
                status: 'publishing',
                quality_report: {
                    ...((task.quality_report as any) || {}),
                    publication_task_delivery: {
                        state: 'provider_result_uncertain', channel_type: channelType, delivery,
                        idempotency_key: idempotencyKey, retry_via_api: false,
                        error: String(error || 'Unknown provider failure'), failed_at: new Date().toISOString()
                    }
                }
            }
        });
    }
}

export default new TelegramTaskPublicationService({ prisma, publisher: publisherService, publicationFacts: publicationFactService });
