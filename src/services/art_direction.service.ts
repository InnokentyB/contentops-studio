import { hasOwnedPublicationHistory, lockOwnedPublicationTask, assertOwnedPublicationMutable } from './publication_owned_guard';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import {getVisualReassessment,lockVisualContent,assertVisualAssessmentBinding,assertVisualDecisionBinding,assertVisualMutationBeforeRelease,visualReassessmentFulfilled,visualReassessmentError,VisualDecisionCode} from './visual_reassessment_binding';
import path from 'path';
import prisma from '../db';
import { assertPublicationTextWithinLimit } from './publication_text_limit';
import storageService from './storage.service';
import { decodeVisualBase64, inspectVisualBinary, isServerResolvableVisualUrl } from './visual_asset_binding.service';
import { requireProjectActorAccess } from './project_access.service';
import {
    blockVisualStorageIngest,
    clearVisualStorageIngestBlock,
    getVisualStorageIngestState
} from './visual_storage_incident.service';
import { placementForContentAcceptance, publicationPlacementAssetContract } from './publication_placement_contract';

const BLOCKING_VISUAL_DECISION = 'BLOCKED';
export const ART_DIRECTION_DECISIONS = [
    'NO_VISUAL_NEEDED',
    'GENERATE',
    'SOURCE_REQUIRED',
    'MANUAL_ASSET_REQUIRED',
    'BLOCKED'
] as const;

export type ArtDirectionDecisionType = typeof ART_DIRECTION_DECISIONS[number];
export type VisualMode = 'required' | 'forbidden' | 'auto_assess';
export type AuthenticityClass = 'ACTUAL_EVIDENCE' | 'OWNER_DOCUMENTATION' | 'CONCEPTUAL_EDITORIAL' | 'SIMULATED_DOCUMENTATION';

export interface ArtDirectionDecisionInput {
    decision: ArtDirectionDecisionType;
    source_content_revision: number;
    channel: string;
    placement: string;
    visual_function?: string | null;
    reason: string;
    post_owns?: string | null;
    visual_adds?: string | null;
    loss_without_visual?: string | null;
    authenticity_class?: AuthenticityClass | null;
    evidence_refs?: unknown[];
    visual_format?: string | null;
    dimensions?: { width?: number; height?: number; aspect_ratio?: string } | null;
    required_text?: string[];
    forbidden_text?: string[];
    visible_copy_budget?: number | null;
    prompt?: string | null;
    alt_text?: string | null;
    acceptance_criteria?: string[];
    recent_asset_refs?: unknown[];
}

export interface VisualReadinessInput {
    enabled: boolean;
    textState?: string | null;
    acceptedRevision?: number | null;
    contentRevision?: number | null;
    visualMode?: string | null;
    visualState?: string | null;
    selectedAssetRevision?: number | null;
    selectedAssetUrl?: string | null;
}

export function defaultVisualMode(channel: string, placement: string): VisualMode {
    const normalizedChannel = channel.toLowerCase();
    const normalizedPlacement = placement.toLowerCase();
    if (normalizedChannel === 'email') return 'forbidden';
    if (normalizedPlacement.includes('story') || normalizedPlacement.includes('reel')) return 'required';
    if (normalizedChannel === 'linkedin' && normalizedPlacement.includes('carousel')) return 'required';
    return 'auto_assess';
}

export function buildArtDirectionPlacementContext(channel: string, placement: string, config?: unknown) {
    return publicationPlacementAssetContract({ type: channel, config }, placement);
}

export function validateArtDirectionDecision(input: ArtDirectionDecisionInput, visualMode: string): ArtDirectionDecisionInput {
    if (!ART_DIRECTION_DECISIONS.includes(input.decision)) throw new Error('[INVALID_VISUAL_DECISION] Unsupported decision');
    if (!Number.isInteger(input.source_content_revision) || input.source_content_revision < 1) {
        throw new Error('[INVALID_CONTENT_REVISION] A positive accepted revision is required');
    }
    if (!input.reason?.trim()) throw new Error('[VISUAL_REASON_REQUIRED] Decision reason is required');
    if (input.authenticity_class === 'SIMULATED_DOCUMENTATION') {
        throw new Error('[SIMULATED_DOCUMENTATION_FORBIDDEN] Simulated documentation cannot be accepted');
    }
    if (visualMode === 'forbidden' && input.decision !== 'NO_VISUAL_NEEDED') {
        throw new Error('[VISUAL_FORBIDDEN] Placement does not allow a visual');
    }
    if (visualMode === 'required' && input.decision === 'NO_VISUAL_NEEDED') {
        throw new Error('[VISUAL_REQUIRED] Placement requires an approved visual');
    }
    if (input.decision === 'NO_VISUAL_NEEDED') {
        if (input.loss_without_visual?.trim()) {
            throw new Error('[VISUAL_FUNCTION_CONFLICT] NO_VISUAL_NEEDED requires an empty loss_without_visual');
        }
        return input;
    }
    if (!input.loss_without_visual?.trim() && input.decision !== 'BLOCKED') {
        throw new Error('[LOSS_WITHOUT_VISUAL_REQUIRED] A functional loss must be stated');
    }
    if (['ACTUAL_EVIDENCE', 'OWNER_DOCUMENTATION'].includes(input.authenticity_class || '')
        && !(input.evidence_refs || []).length
        && !['SOURCE_REQUIRED', 'MANUAL_ASSET_REQUIRED'].includes(input.decision)) {
        throw new Error('[SOURCE_REQUIRED] Real evidence or owner documentation requires evidence_refs');
    }
    if (input.decision === 'GENERATE') {
        if (input.authenticity_class !== 'CONCEPTUAL_EDITORIAL') {
            throw new Error('[GENERATIVE_AUTHENTICITY_CONFLICT] Generation is allowed only for conceptual editorial visuals');
        }
        if (!input.visual_function || !input.visual_format || !input.dimensions?.aspect_ratio
            || !input.prompt?.trim() || !(input.acceptance_criteria || []).length) {
            throw new Error('[INCOMPLETE_VISUAL_BRIEF] Generation requires function, format, dimensions, prompt and acceptance criteria');
        }
    }
    return input;
}

export function calculateVisualReadiness(input: VisualReadinessInput): { ready: boolean; reason: string | null } {
    if (!input.enabled) return { ready: true, reason: null };
    if (input.textState !== 'accepted' || !input.acceptedRevision || input.acceptedRevision !== input.contentRevision) {
        return { ready: false, reason: 'text_not_accepted' };
    }
    if (input.visualMode === 'forbidden') return { ready: true, reason: null };
    if (input.visualState === 'NO_VISUAL_NEEDED') return { ready: true, reason: null };
    if (input.visualState === 'APPROVED') {
        if (input.selectedAssetRevision !== input.acceptedRevision) return { ready: false, reason: 'visual_stale' };
        if (!isServerResolvableVisualUrl(input.selectedAssetUrl)) return { ready: false, reason: 'visual_not_server_resolvable' };
        return { ready: true, reason: null };
    }
    if (input.visualState === 'STALE') return { ready: false, reason: 'visual_stale' };
    if (['SOURCE_REQUIRED', 'MANUAL_ASSET_REQUIRED', 'BLOCKED'].includes(input.visualState || '')) {
        return { ready: false, reason: 'visual_blocked' };
    }
    return { ready: false, reason: 'visual_decision_missing' };
}

function settingEnabled(value?: string | null) {
    return ['1', 'true', 'yes', 'enabled', 'on'].includes((value || '').trim().toLowerCase());
}

export class ArtDirectionService {
    async isEnabled(projectId: number, client: Prisma.TransactionClient | typeof prisma = prisma) {
        const setting = await client.projectSettings.findUnique({
            where: { project_id_key: { project_id: projectId, key: 'art_direction_pipeline_enabled' } }
        });
        return settingEnabled(setting?.value);
    }

    async acceptContentRevision(client: Prisma.TransactionClient, contentItemId: number, actorId: string) {
        let item = await client.contentItem.findUnique({ where: { id: contentItemId }, include: { channel: true } });
        if (!item) throw new Error(`ContentItem ${contentItemId} not found`);
        if (['published', 'removed', 'cancelled'].includes(item.status) || !item.draft_text?.trim()) return null;
        assertPublicationTextWithinLimit(item.channel?.type || item.type, item.draft_text, item.channel?.config);
        const scope = { projectId: item.project_id, taskId: item.id };
        await lockOwnedPublicationTask(client, scope);
        if (await hasOwnedPublicationHistory(client, scope)) return null;
        item = await client.contentItem.findUnique({ where: { id: contentItemId }, include: { channel: true } });
        if (!item || ['published', 'removed', 'cancelled'].includes(item.status) || !item.draft_text?.trim()) return null;
        assertPublicationTextWithinLimit(item.channel?.type || item.type, item.draft_text, item.channel?.config);
        await lockVisualContent(client,item.project_id,contentItemId);
        item=await client.contentItem.findUniqueOrThrow({where:{id:contentItemId},include:{channel:true}});
        if(['published','removed','cancelled'].includes(item.status)||!item.draft_text?.trim())return null;
        assertPublicationTextWithinLimit(item.channel?.type||item.type,item.draft_text,item.channel?.config);
        const reassessment=await getVisualReassessment(client,item.project_id,item.id);
        if(reassessment){
            assertVisualAssessmentBinding(reassessment,reassessment.work_item_id,item,createHash('sha256').update(item.draft_text||'').digest('hex'));
            return client.workItem.findUnique({where:{id:reassessment.work_item_id}});
        }

        const enabled = await this.isEnabled(item.project_id, client);
        const placement = placementForContentAcceptance(
            { type: item.channel?.type || item.type, config: item.channel?.config }, item.visual_placement
        );
        const mode = item.visual_mode || defaultVisualMode(item.channel?.type || item.type, placement);
        await client.contentItem.update({
            where: { id: item.id },
            data: {
                status: !enabled || mode === 'forbidden' ? 'ready_for_execution' : 'approved',
                text_state: 'accepted',
                accepted_revision: item.content_revision,
                visual_mode: mode,
                visual_placement: placement,
                ...(enabled ? {
                    visual_state: mode === 'forbidden' ? 'NO_VISUAL_NEEDED' : 'PENDING_ASSESSMENT',
                    handoff_state: mode === 'forbidden' ? 'ready' : 'blocked'
                } : {})
            }
        });
        if (!enabled || mode === 'forbidden') return null;

        const dedupeKey = `art-direction:${item.id}:${item.content_revision}:${placement}`;
        return client.workItem.upsert({
            where: { dedupe_key: dedupeKey },
            update: {},
            create: {
                project_id: item.project_id,
                week_package_id: item.week_package_id,
                content_item_id: item.id,
                item_key: item.item_key || `content:${item.id}`,
                kind: 'art_direction',
                state: 'available',
                assignee_role: 'art_director',
                input_context_version: item.content_revision,
                dedupe_key: dedupeKey,
                note: `Assess visual fit for revision ${item.content_revision}, placement ${placement}`
            }
        });
    }

    async markRevisionStale(client: Prisma.TransactionClient, contentItemId: number) {
        let item = await client.contentItem.findUnique({ where: { id: contentItemId } });
        if(item){await lockVisualContent(client,item.project_id,item.id);item=await client.contentItem.findUnique({where:{id:contentItemId}});}
        if(item){const request=await getVisualReassessment(client,item.project_id,item.id);if(request&&!await visualReassessmentFulfilled(client,request,item.project_id,item.id,item.selected_asset_id))throw visualReassessmentError('VISUAL_REASSESSMENT_REVISION_LOCKED');}
        if (!item || !(await this.isEnabled(item.project_id, client))) return;
        await client.artDirectionDecision.updateMany({
            where: { content_item_id: item.id, status: 'active' },
            data: { status: 'stale' }
        });
        await client.contentItem.update({
            where: { id: item.id },
            data: { text_state: 'draft', accepted_revision: null, visual_state: 'STALE', handoff_state: 'blocked', selected_asset_id: null }
        });
    }

    async getContext(projectId: number, workItemId: number) {
        const workItem = await prisma.workItem.findFirst({
            where: { id: workItemId, project_id: projectId, kind: 'art_direction' },
            include: { content_item: { include: { channel: true, image_assets: { orderBy: { asset_version: 'desc' }, take: 10 } } } }
        });
        if (!workItem?.content_item) throw new Error('Art-direction work item not found');
        const item = workItem.content_item;
        const channelType = item.channel?.type || item.type;
        const placement = item.visual_placement || 'feed';
        const reassessment=await getVisualReassessment(prisma,projectId,item.id);
        if(reassessment)assertVisualAssessmentBinding(reassessment,workItem.id,item,createHash('sha256').update(item.draft_text||'').digest('hex'));
        return {
            work_item: workItem,
            content: {
                id: item.id,
                accepted_text: item.draft_text,
                source_content_revision: item.accepted_revision,
                channel: channelType,
                placement,
                placement_contract: buildArtDirectionPlacementContext(channelType, placement, item.channel?.config),
                visual_mode: item.visual_mode
            },
            recent_assets: item.image_assets,
            visual_reassessment: reassessment
        };
    }

    async submitDecision(params: {
        projectId: number;
        workItemId: number;
        actorId: string;
        leaseToken: string;
        idempotencyKey: string;
        decision: ArtDirectionDecisionInput;
    }) {
        return prisma.$transaction(async (tx) => {
            const owner=await tx.workItem.findFirst({where:{id:params.workItemId,project_id:params.projectId},select:{content_item_id:true}});
            if(owner?.content_item_id)await lockVisualContent(tx,params.projectId,owner.content_item_id);
            if(owner?.content_item_id){const request=await getVisualReassessment(tx,params.projectId,owner.content_item_id);if(request&&request.work_item_id!==params.workItemId)throw visualReassessmentError('VISUAL_REASSESSMENT_GENERATION_CONFLICT');}
            const cached = await tx.workflowEvent.findUnique({
                where: { project_id_actor_id_command_idempotency_key: {
                    project_id: params.projectId,
                    actor_id: params.actorId,
                    command: 'ba_submit_art_direction_decision',
                    idempotency_key: params.idempotencyKey
                } }
            });
            if (cached?.after_state) return cached.after_state;

            const workItem = await tx.workItem.findFirst({
                where: { id: params.workItemId, project_id: params.projectId },
                include: { content_item: true }
            });
            if (!workItem?.content_item || workItem.kind !== 'art_direction') throw new Error('Art-direction work item not found');
            if (workItem.state !== 'claimed' || workItem.lease_token !== params.leaseToken || workItem.lease_actor_id !== params.actorId) {
                throw new Error('[INVALID_LEASE_TOKEN] Active art-director lease is required');
            }
            if (workItem.lease_expires_at && workItem.lease_expires_at < new Date()) throw new Error('[LEASE_EXPIRED] Art-direction lease expired');
            const item = workItem.content_item;
            const reassessment=await getVisualReassessment(tx,params.projectId,item.id);
            if(reassessment){assertVisualAssessmentBinding(reassessment,workItem.id,item,createHash('sha256').update(item.draft_text||'').digest('hex'));await assertVisualMutationBeforeRelease(tx,params.projectId,item.id);}
            if (item.accepted_revision !== params.decision.source_content_revision || item.content_revision !== item.accepted_revision) {
                throw new Error('[STALE_CONTENT_REVISION] Decision does not match the accepted content revision');
            }
            if(reassessment&&params.decision.decision===VisualDecisionCode.NotNeeded)throw visualReassessmentError('VISUAL_REASSESSMENT_OWNER_VISUAL_REQUIRED');
            const scope = { projectId: params.projectId, taskId: item.id };
            await lockOwnedPublicationTask(tx, scope);
            if (params.decision.decision !== BLOCKING_VISUAL_DECISION) await assertOwnedPublicationMutable(tx, scope);
            const validated = validateArtDirectionDecision(params.decision, item.visual_mode);
            if(reassessment&&(validated.channel!==(await tx.socialChannel.findUnique({where:{id:reassessment.channel_id}}))?.type||validated.placement!==reassessment.placement))throw visualReassessmentError('VISUAL_REASSESSMENT_PACKAGE_CONFLICT');
            const version = item.visual_decision_version + 1;
            await tx.artDirectionDecision.updateMany({ where: { content_item_id: item.id, status: 'active' }, data: { status: 'superseded' } });
            const stored = await tx.artDirectionDecision.create({
                data: {
                    project_id: params.projectId,
                    content_item_id: item.id,
                    work_item_id: workItem.id,
                    decision_version: version,
                    source_content_revision: validated.source_content_revision,
                    channel: validated.channel,
                    placement: validated.placement,
                    decision: validated.decision,
                    visual_function: validated.visual_function,
                    reason: validated.reason,
                    post_owns: validated.post_owns,
                    visual_adds: validated.visual_adds,
                    loss_without_visual: validated.loss_without_visual,
                    authenticity_class: validated.authenticity_class,
                    evidence_refs: (validated.evidence_refs || []) as Prisma.InputJsonValue,
                    visual_format: validated.visual_format,
                    dimensions: (validated.dimensions || {}) as Prisma.InputJsonValue,
                    required_text: (validated.required_text || []) as Prisma.InputJsonValue,
                    forbidden_text: (validated.forbidden_text || []) as Prisma.InputJsonValue,
                    visible_copy_budget: validated.visible_copy_budget,
                    prompt: validated.prompt,
                    alt_text: validated.alt_text,
                    acceptance_criteria: (validated.acceptance_criteria || []) as Prisma.InputJsonValue,
                    recent_asset_refs: (validated.recent_asset_refs || []) as Prisma.InputJsonValue,
                    actor_id: params.actorId
                }
            });
            const stateByDecision: Record<ArtDirectionDecisionType, string> = {
                NO_VISUAL_NEEDED: 'NO_VISUAL_NEEDED', GENERATE: 'BRIEFED', SOURCE_REQUIRED: 'SOURCE_REQUIRED',
                MANUAL_ASSET_REQUIRED: 'MANUAL_ASSET_REQUIRED', BLOCKED: 'BLOCKED'
            };
            await tx.contentItem.update({
                where: { id: item.id },
                data: {
                    status: validated.decision === 'NO_VISUAL_NEEDED' ? 'ready_for_execution' : 'approved',
                    visual_state: stateByDecision[validated.decision],
                    visual_decision_version: version,
                    handoff_state: validated.decision === 'NO_VISUAL_NEEDED' ? 'ready' : 'blocked'
                }
            });
            const finished=await tx.workItem.updateMany({ where: { id: workItem.id,state:'claimed',lease_token:params.leaseToken,lease_actor_id:params.actorId,OR:[{lease_expires_at:null},{lease_expires_at:{gte:new Date()}}] }, data: { state: 'completed', result_version: version, result_payload: validated as unknown as Prisma.InputJsonValue, lease_token: null, lease_actor_id: null, lease_expires_at: null } });
            if(finished.count!==1)throw visualReassessmentError('VISUAL_REASSESSMENT_LEASE_CONFLICT');

            if (validated.decision === 'GENERATE') {
                const dedupeKey = `visual-generate:${item.id}:${item.content_revision}:${version}:1`;
                await tx.workItem.upsert({
                    where: { dedupe_key: dedupeKey }, update: {}, create: {
                        project_id: item.project_id, week_package_id: item.week_package_id, content_item_id: item.id,
                        item_key: item.item_key || `content:${item.id}`, kind: 'visual_generate', state: 'available',
                        assignee_role: 'system:image_provider', input_context_version: item.content_revision, dedupe_key: dedupeKey,
                        result_payload: { decision_id: stored.id, prompt: stored.prompt, placement: stored.placement } as Prisma.InputJsonValue
                    }
                });
            } else if (['SOURCE_REQUIRED', 'MANUAL_ASSET_REQUIRED'].includes(validated.decision)) {
                const dedupeKey = `visual-source:${item.id}:${item.content_revision}:${version}`;
                await tx.workItem.upsert({
                    where: { dedupe_key: dedupeKey }, update: {}, create: {
                        project_id: item.project_id, week_package_id: item.week_package_id, content_item_id: item.id,
                        item_key: item.item_key || `content:${item.id}`, kind: 'visual_source_collect', state: 'blocked',
                        assignee_role: 'owner_or_smm', input_context_version: item.content_revision, dedupe_key: dedupeKey,
                        reason_code: validated.decision, missing_resource_refs: (validated.evidence_refs || []) as Prisma.InputJsonValue
                    }
                });
            }
            if(reassessment){
                const keys=[`visual-generate:${item.id}:${item.content_revision}:${version}:1`,`visual-source:${item.id}:${item.content_revision}:${version}`];
                const downstream=await tx.workItem.findMany({where:{project_id:params.projectId,content_item_id:item.id,dedupe_key:{in:keys}}});
                for(const work of downstream)await tx.workItem.update({where:{id:work.id},data:{result_payload:{decision_id:stored.id,reassessment_generation:reassessment.generation,...(work.kind==='visual_generate'?{prompt:stored.prompt,placement:stored.placement}:{})}}});
            }
            const result = { decision_id: stored.id, decision_version: version, visual_state: stateByDecision[validated.decision] };
            await tx.workflowEvent.create({ data: { project_id: params.projectId, work_item_id: workItem.id, content_item_id: item.id, actor_id: params.actorId, command: 'ba_submit_art_direction_decision', idempotency_key: params.idempotencyKey, after_state: result } });
            return result;
        });
    }

    async getReadiness(projectId: number, contentItemId: number) {
        const item = await prisma.contentItem.findFirst({
            where: { id: contentItemId, project_id: projectId },
            include: { selected_asset: true, art_direction_decisions: { orderBy: { decision_version: 'desc' }, take: 1 } }
        });
        if (!item) throw new Error('Content item not found');
        const enabled = await this.isEnabled(projectId);
        const reassessment=await getVisualReassessment(prisma,projectId,contentItemId);
        if(reassessment)assertVisualAssessmentBinding(reassessment,reassessment.work_item_id,item,createHash('sha256').update(item.draft_text||'').digest('hex'));
        const fulfilled=reassessment?await visualReassessmentFulfilled(prisma,reassessment,projectId,contentItemId,item.selected_asset_id):true;
        const storageState = await getVisualStorageIngestState(projectId);
        const visualReadiness = calculateVisualReadiness({ enabled:enabled||Boolean(reassessment), textState: item.text_state, acceptedRevision: item.accepted_revision, contentRevision: item.content_revision, visualMode: item.visual_mode, visualState: item.visual_state, selectedAssetRevision: item.selected_asset?.content_revision, selectedAssetUrl: item.selected_asset?.file_url });
        const effectiveReadiness = reassessment&&(!fulfilled||item.visual_mode!=='required'||item.visual_state!=='APPROVED'||item.selected_asset?.status!=='approved')
            ?{ready:false,reason:'visual_reassessment_pending_current_review'}: storageState.blocked
            ? { ready: false, reason: storageState.reason || 'storage_ingest_blocked' }
            : visualReadiness;
        return {
            ...effectiveReadiness,
            enabled,
            content_item_id: item.id,
            text_state: item.text_state,
            accepted_revision: item.accepted_revision,
            content_revision: item.content_revision,
            visual_state: item.visual_state,
            handoff_state: effectiveReadiness.ready ? 'ready' : 'blocked',
            storage_ingest: storageState,
            visual_mode: item.visual_mode,
            placement: item.visual_placement,
            selected_asset: item.selected_asset,
            decision: item.art_direction_decisions[0] || null
        };
    }

    async attachVisualSource(params: { projectId: number; actorId: string; contentItemId: number; fileUrl?: string; fileDataBase64?: string; fileName?: string; mimeType?: string; provenance: Record<string, unknown>; altText?: string; decisionId?:number; reassessmentGeneration?:string }, internalTx?: Prisma.TransactionClient) {
        const db=internalTx||prisma;
        await requireProjectActorAccess(params.projectId, params.actorId, db);
        await assertOwnedPublicationMutable(db, { projectId: params.projectId, taskId: params.contentItemId });
        if (!Object.keys(params.provenance || {}).length) throw new Error('[PROVENANCE_REQUIRED] Visual source provenance is required');
        const sourceTarget = await db.contentItem.findFirst({
            where: { id: params.contentItemId, project_id: params.projectId },
            include: { art_direction_decisions: { where: { status: 'active' }, orderBy: { decision_version: 'desc' }, take: 1 } }
        });
        if (!sourceTarget || !sourceTarget.accepted_revision || sourceTarget.accepted_revision !== sourceTarget.content_revision) {
            throw new Error('[TEXT_NOT_ACCEPTED] Attach sources only to the current accepted revision');
        }
        if (!sourceTarget.art_direction_decisions[0]
            || !['SOURCE_REQUIRED', 'MANUAL_ASSET_REQUIRED'].includes(sourceTarget.art_direction_decisions[0].decision)) {
            throw new Error('[SOURCE_NOT_REQUESTED] Active decision does not request a source');
        }
        const currentRequest=await getVisualReassessment(db,params.projectId,sourceTarget.id);
        if(currentRequest&&(params.reassessmentGeneration!==currentRequest.generation||params.decisionId!==sourceTarget.art_direction_decisions[0].id))throw visualReassessmentError('VISUAL_REASSESSMENT_GENERATION_CONFLICT');
        let fileUrl = params.fileUrl?.trim() || '';
        let provenance = { ...params.provenance } as Record<string, unknown>;
        if (params.fileDataBase64) {
            const buffer = decodeVisualBase64(params.fileDataBase64);
            const metadata = inspectVisualBinary(buffer, params.mimeType);
            const extension = metadata.mime_type === 'image/jpeg' ? '.jpg' : `.${metadata.mime_type.split('/')[1]}`;
            const originalName = params.fileName ? path.basename(params.fileName) : `source${extension}`;
            const objectKey = `visual-sources/project-${params.projectId}/content-${params.contentItemId}/${metadata.sha256}${extension}`;
            try {
                fileUrl = await storageService.uploadFileFromBuffer(buffer, metadata.mime_type, objectKey);
            } catch (error) {
                await blockVisualStorageIngest(params.projectId, params.contentItemId, error);
                throw error;
            }
            if (!isServerResolvableVisualUrl(fileUrl)) {
                const error = new Error('[VISUAL_INGEST_NOT_DURABLE] Managed storage did not return a server-resolvable HTTPS URL');
                await blockVisualStorageIngest(params.projectId, params.contentItemId, error);
                throw error;
            }
            await clearVisualStorageIngestBlock(params.projectId);
            provenance = {
                ...provenance,
                planner_storage: {
                    managed: true,
                    provider: storageService.getProvider(),
                    object_key: objectKey,
                    original_file_name: originalName,
                    ...metadata
                }
            };
        } else if (!isServerResolvableVisualUrl(fileUrl)) {
            throw new Error('[VISUAL_SOURCE_BYTES_REQUIRED] Local visual sources must be attached with fileDataBase64 for durable ingestion');
        }
        const record = async (tx: Prisma.TransactionClient) => {
            await lockVisualContent(tx,params.projectId,params.contentItemId);
            const scope = { projectId: params.projectId, taskId: params.contentItemId };
            await lockOwnedPublicationTask(tx, scope);
            await assertOwnedPublicationMutable(tx, scope);
            const item = await tx.contentItem.findFirst({ where: { id: params.contentItemId, project_id: params.projectId }, include: { art_direction_decisions: { where: { status: 'active' }, orderBy: { decision_version: 'desc' }, take: 1 } } });
            if (!item || !item.accepted_revision || item.accepted_revision !== item.content_revision) throw new Error('[TEXT_NOT_ACCEPTED] Attach sources only to the current accepted revision');
            const decision = item.art_direction_decisions[0];
            const reassessment=await getVisualReassessment(tx,params.projectId,item.id);
            if(reassessment){
                if(params.reassessmentGeneration!==reassessment.generation||params.decisionId!==decision?.id)throw visualReassessmentError('VISUAL_REASSESSMENT_GENERATION_CONFLICT');
                assertVisualAssessmentBinding(reassessment,reassessment.work_item_id,item,createHash('sha256').update(item.draft_text||'').digest('hex'));
                await assertVisualDecisionBinding(tx,reassessment,params.projectId,item.id,decision?.id||null);await assertVisualMutationBeforeRelease(tx,params.projectId,item.id);
            }
            if (!decision || !['SOURCE_REQUIRED', 'MANUAL_ASSET_REQUIRED'].includes(decision.decision)) throw new Error('[SOURCE_NOT_REQUESTED] Active decision does not request a source');
            const latest = await tx.imageAsset.findFirst({ where: { content_item_id: item.id }, orderBy: { asset_version: 'desc' } });
            const asset = await tx.imageAsset.create({ data: {
                project_id: item.project_id, content_item_id: item.id, decision_id: decision.id, content_revision: item.content_revision,
                placement: decision.placement, asset_version: (latest?.asset_version || 0) + 1, prompt: 'Source-provided visual',
                provider: 'source', alt_text: params.altText || decision.alt_text, file_url: fileUrl,
                provenance: provenance as Prisma.InputJsonValue, status: 'candidate'
            } });
            const dedupeKey = `visual-review:${asset.id}:${asset.asset_version}`;
            await tx.workItem.upsert({ where: { dedupe_key: dedupeKey }, update: {}, create: {
                project_id: item.project_id, week_package_id: item.week_package_id, content_item_id: item.id,
                item_key: item.item_key || `content:${item.id}`, kind: 'visual_review', state: 'available', assignee_role: 'visual_reviewer',
                input_context_version: item.content_revision, dedupe_key: dedupeKey,
                result_payload: { asset_id: asset.id, decision_id: decision.id,...(reassessment?{reassessment_generation:reassessment.generation}:{}) } as Prisma.InputJsonValue
            } });
            await tx.contentItem.update({ where: { id: item.id }, data: { visual_state: 'IN_REVIEW', handoff_state: 'blocked' } });
            return { asset_id: asset.id, visual_state: 'IN_REVIEW', content_revision: item.content_revision };
        };
        return internalTx ? record(internalTx) : prisma.$transaction(record);
    }

    async assertPublicationReady(projectId: number, contentItemId: number) {
        const readiness = await this.getReadiness(projectId, contentItemId);
        if (!readiness.ready) throw new Error(`[VISUAL_GATE_BLOCKED] ${readiness.reason}`);
        return readiness;
    }

    async backfillProject(projectId: number, actorId: string) {
        if (!(await this.isEnabled(projectId))) throw new Error('[ART_DIRECTION_DISABLED] Enable the project pipeline before backfill');
        const candidates = await prisma.contentItem.findMany({
            where: {
                project_id: projectId,
                status: { notIn: ['published', 'removed', 'cancelled', 'skipped'] },
                draft_text: { not: null }
            },
            select: { id: true, content_revision: true }
        });
        let queued = 0;
        for (const candidate of candidates) {
            await prisma.$transaction(async (tx) => {
                const scope = { projectId, taskId: candidate.id };
                await lockOwnedPublicationTask(tx, scope);
                if (await hasOwnedPublicationHistory(tx, scope)) return;
                if (candidate.content_revision < 1) {
                    await tx.contentItem.update({ where: { id: candidate.id }, data: { content_revision: 1 } });
                }
                const workItem = await this.acceptContentRevision(tx, candidate.id, actorId);
                if (workItem) queued += 1;
            });
        }
        return { project_id: projectId, candidates: candidates.length, art_direction_work_items: queued };
    }
}

export const artDirectionService = new ArtDirectionService();
export default artDirectionService;
