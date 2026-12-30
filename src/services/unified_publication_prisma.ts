import {reconcileOwnerObservedVk} from './vk_owner_observed_reconciliation';
import {persistPublicationTrace} from './publication_trace';
import {publicationRemoteFailureOutcome} from './publication_remote_outcome';
import prisma from '../db';
import { isVkRemoteDeliveryReady, deliverVkViaRemoteAdapter, reconcileAbsentVkRemoteTask } from './vk_remote_delivery.client';
import { isDzenRemoteDeliveryReady, deliverDzenViaRemoteAdapter } from './dzen_remote_delivery.client';
import { isDzenPublicationPlatform } from './vk_publication_route_contract';
import { isDevtoApiReady, publishDevtoArticle } from './devto_api.service';
import { isManualOnlyPlatform, normalizePlatformType } from './platform_catalog';
import { resolveEffectiveTransport } from './publication_transport';
import { buildManualHandoffPack } from './manual_handoff_pack';
import { assertSafePublicHttpsUrl, isDomainAllowedForChannel } from './manual_reconciliation_verifier';
import { resolveLinkedInCredentials } from './linkedin_connection_credentials';
import { resolveEffectiveChannelConfig } from '../utils/channel.utils';
import { publishDirect } from './mcp_publication/direct_publish';
import { UNIFIED_APPROVE_COMMAND } from './unified_publication_contract';
import type { UnifiedDispatchOutcome, UnifiedPublicationDeps, UnifiedTaskRecord } from './unified_publication.service';
import type { Prisma } from '@prisma/client';
import {reconcileVerifiedVkPublication} from './vk_verified_reconciliation';
import {recoverAbsentVkPublication,vkAbsenceRecoveryDependencies} from './vk_absence_recovery';

function asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function hasExplicitManualOnlyMode(config: Record<string, unknown>): boolean {
    const workflowMode = String(config.workflow_mode ?? '').trim().toLowerCase();
    if (['manual', 'manual_handoff', 'prepare_only', 'browser_required'].includes(workflowMode)) {
        return true;
    }
    const modes = config.execution_modes;
    return Array.isArray(modes) && modes.length > 0
        && modes.every((mode) => typeof mode === 'string'
            && ['manual', 'manual_handoff', 'browser_required', 'browser'].includes(mode.trim().toLowerCase()));
}

function nonEmptyString(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0;
}

/** Extract Telegram album image URLs (2..10 items) from task assets without mutating single-image paths. */
export function extractTelegramAlbumImageUrls(assets: unknown): string[] | undefined {
    const record = asRecord(assets);
    const candidate = Array.isArray(record.carousel_images)
        ? record.carousel_images
        : Array.isArray(record.media_urls)
            ? record.media_urls
            : null;
    if (!candidate) return undefined;
    const urls = candidate
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean);
    return urls.length >= 2 && urls.length <= 10 ? urls : undefined;
}

/**
 * Fail-closed adapter readiness evaluation for the unified publication facade.
 * Never returns true for unknown, manual-only, or unconfigured channels.
 */
export function evaluateUnifiedAdapterReadiness(
    projectId: number,
    task: Pick<UnifiedTaskRecord, 'channel'>,
    deps: {
        vkReady?: typeof isVkRemoteDeliveryReady;
        dzenReady?: typeof isDzenRemoteDeliveryReady;
        devtoReady?: typeof isDevtoApiReady;
        linkedInEnabled?: () => boolean;
        linkedInCredentials?: typeof resolveLinkedInCredentials;
    } = {}
): boolean {
    if (!task.channel || !task.channel.is_active) return false;
    const rawType = task.channel.type.trim().toLowerCase();
    const canonicalType = normalizePlatformType(rawType);
    const channelConfig = asRecord(task.channel.config);

    if (canonicalType === 'vk') {
        const check = deps.vkReady ?? isVkRemoteDeliveryReady;
        return check(projectId, channelConfig);
    }
    if (isDzenPublicationPlatform(rawType)) {
        const check = deps.dzenReady ?? isDzenRemoteDeliveryReady;
        return check(projectId, channelConfig);
    }

    if (resolveEffectiveTransport(task.channel).transport === 'manual_handoff') {
        return false;
    }

    let effective: Record<string, unknown>;
    try {
        effective = asRecord(resolveEffectiveChannelConfig(rawType, channelConfig));
    } catch {
        return false;
    }
    if (hasExplicitManualOnlyMode(effective)) return false;

    if (canonicalType === 'devto') {
        const check = deps.devtoReady ?? isDevtoApiReady;
        return check(channelConfig);
    }
    if (canonicalType === 'telegram') {
        return Boolean(
            (typeof effective.telegram_channel_id === 'number' && Number.isFinite(effective.telegram_channel_id))
            || nonEmptyString(effective.telegram_channel_id)
            || nonEmptyString(effective.channel_username)
            || nonEmptyString(effective.handle)
        );
    }
    if (canonicalType === 'linkedin') {
        const enabled = (deps.linkedInEnabled ?? (() => process.env.LINKEDIN_API_DELIVERY_ENABLED === 'true'))();
        if (!enabled) return false;
        try {
            const creds = (deps.linkedInCredentials ?? resolveLinkedInCredentials)(channelConfig, {
                projectId,
                channelId: task.channel.id,
            });
            return Boolean(creds.verified && creds.token);
        } catch {
            return false;
        }
    }
    if (canonicalType === 'threads') {
        return nonEmptyString(effective.threads_user_id) && nonEmptyString(effective.access_token);
    }
    if (canonicalType === 'reddit') {
        return Boolean(
            (nonEmptyString(effective.client_id) || nonEmptyString(process.env.REDDIT_CLIENT_ID))
            && (nonEmptyString(effective.client_secret) || nonEmptyString(process.env.REDDIT_CLIENT_SECRET))
            && (nonEmptyString(effective.username) || nonEmptyString(process.env.REDDIT_USERNAME))
            && (nonEmptyString(effective.password) || nonEmptyString(process.env.REDDIT_PASSWORD))
        );
    }
    if (canonicalType === 'ok') {
        return Boolean(
            nonEmptyString(effective.access_token)
            && nonEmptyString(effective.application_key)
            && nonEmptyString(effective.application_secret_key)
            && (nonEmptyString(effective.group_id) || nonEmptyString(effective.vk_id) || nonEmptyString(effective.telegram_channel_id))
        );
    }
    if (canonicalType === 'habr') {
        return nonEmptyString(effective.cookies) || nonEmptyString(effective.webhook_url);
    }
    if (canonicalType === 'vc') {
        return Boolean(
            ((nonEmptyString(effective.access_token) || nonEmptyString(effective.api_key)) && nonEmptyString(effective.subsite_id))
            || nonEmptyString(effective.webhook_url)
        );
    }
    return false;
}

function createDeps(client: Prisma.TransactionClient | typeof prisma): UnifiedPublicationDeps {
    return {
        transaction<T>(work: (tx: UnifiedPublicationDeps) => Promise<T>): Promise<T> {
            return prisma.$transaction((tx) => work(createDeps(tx)), { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
        },
        async getMember(projectId, userId) {
            const m = await client.projectMember.findUnique({
                where: { project_id_user_id: { project_id: projectId, user_id: userId } },
                select: { role: true, user: { select: { is_demo: true } } },
            });
            return m ? { role: m.role, isDemo: m.user.is_demo } : null;
        },
        async getTask(projectId, taskId): Promise<UnifiedTaskRecord | null> {
            const row = await client.contentItem.findFirst({
                where: { id: taskId, project_id: projectId },
                include: { channel: true, selected_asset: true, publication_fact: true },
            });
            return row?{...row,publication_fact:row.publication_fact?{...row.publication_fact,permalink:row.publication_fact.public_url}:null} as UnifiedTaskRecord:null;
        },
        async isAdapterReady(projectId, task) {
            return evaluateUnifiedAdapterReadiness(projectId, task);
        },
        buildHandoffPack(task) {
            if (!task.channel) return undefined;
            const resolved = resolveEffectiveTransport(task.channel);
            if (resolved.transport !== 'manual_handoff') return undefined;
            return buildManualHandoffPack(task);
        },
        async findApprovalEvent(projectId, taskId, idempotencyKey) {
            return client.workflowEvent.findFirst({
                where: {
                    project_id: projectId,
                    content_item_id: taskId,
                    command: UNIFIED_APPROVE_COMMAND,
                    ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
                },
                orderBy: { id: 'desc' },
                select: { idempotency_key: true, after_state: true },
            });
        },
        async setOwnerReleased(projectId, taskId) {
            const updated = await client.contentItem.updateMany({
                where: { id: taskId, project_id: projectId },
                data: { publication_mode: 'owner_released' },
            });
            return updated.count;
        },
        async recordEvent(event) {
            await client.workflowEvent.create({
                data: {
                    project_id: event.project_id,
                    content_item_id: event.content_item_id,
                    actor_id: event.actor_id,
                    command: event.command,
                    idempotency_key: event.idempotency_key,
                    after_state: event.after_state as Prisma.InputJsonValue,
                },
            });
        },
        async listAttempts(projectId, taskId) {
            const rows = await client.deliveryAttempt.findMany({
                where: { project_id: projectId, content_item_id: taskId },
                orderBy: { id: 'asc' },
                select: { id: true, project_id: true, content_item_id: true, status: true },
            });
            return rows;
        },
        async dispatch(task, idempotencyKey): Promise<UnifiedDispatchOutcome> {
            if (!task.channel) throw Error('[CHANNEL_INACTIVE]');
            if (resolveEffectiveTransport(task.channel).transport === 'manual_handoff') {
                return {
                    outcome: 'blocked', reason: 'MANUAL_HANDOFF_REQUIRED', retryAllowed: false,
                    message: 'The channel requires manual handoff. No automated request was sent.',
                    remediation: 'Review the handoff pack with the owner and reconcile any previous attempts before proceeding.',
                };
            }
            if (task.channel.type === 'vk') {
                try {
                    const res = await deliverVkViaRemoteAdapter({
                        projectId: task.project_id,
                        taskId: task.id,
                        channel: { id: task.channel.id, config: (task.channel.config ?? {}) as Record<string, unknown> },
                        text: task.draft_text ?? '',
                        imageUrl: task.visual_placement !== 'clip' ? task.selected_asset?.file_url : undefined,
                        videoUrl: task.visual_placement === 'clip' ? task.selected_asset?.file_url : undefined,
                        placement: task.visual_placement === 'clip' ? 'clip' : 'feed',
                        idempotencyKey,
                    },{onTrace:event=>persistPublicationTrace(client,event)});
                    return { outcome: 'published', permalink: res.publishedLink,traceId:res.traceId,diagnostic:res.diagnostic };
                } catch (err: unknown) {
                    return publicationRemoteFailureOutcome(err);
                }
            }
            if (isDzenPublicationPlatform(task.channel.type)) {
                try {
                    const rawText = task.draft_text ?? '';
                    const isPost = task.visual_placement === 'feed' || task.visual_placement === 'post';
                    const firstLine = rawText.split(/\r?\n/, 1)[0]?.replace(/^#+\s*/, '').trim() ?? '';
                    const res = await deliverDzenViaRemoteAdapter({
                        projectId: task.project_id,
                        taskId: task.id,
                        channel: {
                            id: task.channel.id,
                            type: task.channel.type,
                            config: (task.channel.config ?? {}) as Record<string, unknown>,
                        },
                        placement: isPost ? 'post' : 'article',
                        title: isPost ? undefined : firstLine,
                        text: rawText,
                        imageUrl: task.selected_asset?.file_url,
                        idempotencyKey,
                    });
                    return { outcome: 'published', permalink: res.publishedLink };
                } catch (err: unknown) {
                    const msg = err instanceof Error ? err.message : '';
                    const pre = /^\[DZEN_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:([A-Z0-9_]+)\]/.exec(msg);
                    if (pre) return { outcome: 'failed_before_submit', reason: pre[1], retryAllowed: true };
                    return { outcome: 'uncertain_after_submit', reason: 'DZEN_PUBLICATION_UNCERTAIN', retryAllowed: false };
                }
            }
            const canonicalType = normalizePlatformType(task.channel.type);
            if (canonicalType === 'linkedin') {
                return { outcome: 'blocked', reason: 'LINKEDIN_API_GOVERNED_ROUTE_REQUIRED', retryAllowed: false };
            }
            if (canonicalType === 'devto') {
                if (!isDevtoApiReady(task.channel.config)) {
                    return { outcome: 'blocked', reason: 'DEVTO_API_KEY_REQUIRED', retryAllowed: false };
                }
                const rawText = task.draft_text ?? '';
                const firstLine = rawText.split(/\r?\n/, 1)[0]?.replace(/^#+\s*/, '').trim() ?? '';
                try {
                    const res = await publishDevtoArticle(task.channel.config, {
                        title: firstLine || 'Article',
                        bodyMarkdown: rawText,
                        coverImageUrl: task.selected_asset?.file_url,
                    });
                    return { outcome: 'published', permalink: res.url };
                } catch (err: unknown) {
                    const msg = err instanceof Error ? err.message : '';
                    const pre = /^\[DEVTO_API_FAILED_BEFORE_SUBMIT:([A-Z0-9_]+)\]/.exec(msg);
                    if (pre) return { outcome: 'failed_before_submit', reason: pre[1], retryAllowed: true };
                    return { outcome: 'uncertain_after_submit', reason: 'DEVTO_PUBLICATION_UNCERTAIN', retryAllowed: false };
                }
            }
            if (!evaluateUnifiedAdapterReadiness(task.project_id, task)) {
                return {
                    outcome: 'blocked',
                    reason: isManualOnlyPlatform(task.channel.type) ? 'MANUAL_HANDOFF_REQUIRED' : 'ADAPTER_NOT_READY',
                    retryAllowed: false,
                };
            }
            const telegramAlbumUrls = canonicalType === 'telegram'
                ? extractTelegramAlbumImageUrls(task.assets)
                : undefined;
            const direct = await publishDirect({
                projectId: task.project_id,
                channelId: task.channel.id,
                text: task.draft_text ?? '',
                imageUrl: task.selected_asset?.file_url,
                ...(telegramAlbumUrls ? { imageUrls: telegramAlbumUrls } : {}),
            });
            const permalink = typeof direct === 'object' && direct && 'published_link' in direct && typeof direct.published_link === 'string'
                ? direct.published_link
                : null;
            return { outcome: permalink ? 'published' : 'uncertain_after_submit', permalink };
        },
        async recordManualReconciliation(projectId, taskId, permalink) {
            const task=await client.contentItem.findFirst({where:{id:taskId,project_id:projectId},select:{channel:{select:{type:true,config:true}}}});
            if(!task?.channel)throw Error('[PUBLICATION_TASK_NOT_FOUND]');
            if(task.channel?.type==='vk')throw Error('[CANONICAL_FACT_RECONCILIATION_REQUIRED] Verified VK canonical fact lifecycle is required; task status/link cannot substitute for a fact');
            const parsedUrl = assertSafePublicHttpsUrl(permalink);
            const domainCheck = isDomainAllowedForChannel(parsedUrl, task.channel.config);
            if (!domainCheck.allowed) {
                throw Error(`[PERMALINK_DOMAIN_MISMATCH] Permalink host '${parsedUrl.hostname}' does not match channel domain '${domainCheck.expectedHost}'`);
            }
            const changed=await client.contentItem.updateMany({
                where: { id: taskId, project_id: projectId, channel:{type:{not:'vk'}} },
                data: { published_link: parsedUrl.toString(), status: 'published' },
            });
            if(changed.count!==1)throw Error('[CANONICAL_FACT_RECONCILIATION_REQUIRED] Channel binding changed; no publication success recorded');
            return { id: taskId, permalink: parsedUrl.toString() };
        },
        async reconcileRemoteAbsent(task) {
            if (task.channel?.type === 'vk') {
                return reconcileAbsentVkRemoteTask({
                    projectId: task.project_id,
                    taskId: task.id,
                    channelConfig: (task.channel.config ?? {}) as Record<string, unknown>,
                });
            }
            return { resolved: false, previousState: null };
        },
        async recoverRemoteAbsence(task,actorId) {
            return recoverAbsentVkPublication({projectId:task.project_id,taskId:task.id,actorId},vkAbsenceRecoveryDependencies(prisma));
        },
        async reconcileOwnerObserved(task,input){
            if(task.channel?.type!=='vk'||!input.traceId||!input.confirmedPermalink||!input.ownerAttestation)throw Error('[OWNER_NATIVE_INPUT_INVALID]');
            return reconcileOwnerObservedVk({projectId:task.project_id,taskId:task.id,traceId:input.traceId,claimedPublicUrl:input.confirmedPermalink,...input.ownerAttestation});
        },
        async reconcileVerifiedRemote(task,traceId,claimedPublicUrl,actorId){
            if(task.channel?.type!=='vk')throw Error('[VK_VERIFICATION_UNAVAILABLE]');
            return reconcileVerifiedVkPublication({projectId:task.project_id,taskId:task.id,traceId,claimedPublicUrl,actorId});
        },
    };
}

export function productionUnifiedPublicationDeps(): UnifiedPublicationDeps {
    return createDeps(prisma);
}
