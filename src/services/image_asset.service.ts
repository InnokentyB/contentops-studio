const GENERATED_VISUAL_DECISION = 'GENERATE';
import prisma from '../db';
import { Prisma } from '@prisma/client';
import {createHash} from 'node:crypto';
import {getVisualReassessment,lockVisualContent,assertVisualAssessmentBinding,assertVisualDecisionBinding,assertVisualMutationBeforeRelease,visualReassessmentError,VISUAL_REASSESSMENT_COMPLETE,VisualReviewOutcome} from './visual_reassessment_binding';
import { assertOwnedRestMutable, withOwnedRestMutation } from './owned_publication_rest_guard';
import { lockOwnedPublicationTask } from './publication_owned_guard';
import { requireProjectActorAccess } from './project_access.service';
import { assertVisualGenerationGate } from './visual_generation_policy';
import path from 'path';
import storageService from './storage.service';
import { decodeVisualBase64, inspectVisualBinary, isServerResolvableVisualUrl } from './visual_asset_binding.service';
import { blockVisualStorageIngest, clearVisualStorageIngestBlock } from './visual_storage_incident.service';

export interface GenerateImageAssetArgs {
    projectId: number;
    actorId: string;
    contentItemId: number;
    prompt: string;
    provider?: string;
    model?: string;
    seed?: number;
    promptVersion?: number;
    altText?: string;
    aspectRatio?: string;
    decisionId?: number;
    contentRevision?: number;
    placement?: string;
    fileUrl?: string;
    fileDataBase64?: string;
    fileName?: string;
    mimeType?: string;
    provenance?: Record<string, unknown>;
}

export interface ReviewImageAssetArgs {
    projectId: number;
    actorId: string;
    assetId: number;
    decision: 'approved' | 'rejected';
    reason?: string;
    qaReport?: Record<string, unknown>;
    workItemId?: number;
    leaseToken?: string;
    reassessmentGeneration?: string;
}

export interface ListImageAssetsArgs {
    projectId: number;
    actorId: string;
    contentItemId: number;
}

export async function cancelSupersededVisualWork(tx: { workItem: { updateMany(args: Prisma.WorkItemUpdateManyArgs): Promise<Prisma.BatchPayload> } }, asset: {
    id: number;
    project_id: number;
    content_item_id: number;
    content_revision: number;
    placement: string | null;
    decision_id: number | null;
}) {
    return tx.workItem.updateMany({
        where: {
            project_id: asset.project_id,
            content_item_id: asset.content_item_id,
            input_context_version: asset.content_revision,
            kind: { in: ['visual_generate', 'visual_review'] },
            state: { notIn: ['completed', 'cancelled'] },
            OR: [
                { result_payload: { path: ['placement'], equals: asset.placement ?? Prisma.JsonNull } },
                { result_payload: { path: ['decision_id'], equals: asset.decision_id ?? Prisma.JsonNull } }
            ]
        },
        data: {
            state: 'cancelled',
            reason_code: 'superseded_by_selected_asset',
            note: `Superseded by approved selected asset ${asset.id}`,
            lease_token: null,
            lease_actor_id: null,
            lease_expires_at: null
        }
    });
}

export class ImageAssetService {
    /**
     * Generate an image asset candidate recording prompt, seed, model, provider, altText, and version history.
     */
    async generateImageAsset(args: GenerateImageAssetArgs, internalTx?: Prisma.TransactionClient) {
        const db = internalTx || prisma;
        const {
            projectId,
            contentItemId,
            prompt,
            provider = 'google',
            model = 'gemini-3.1-flash-lite-image',
            seed = 42,
            promptVersion = 1,
            altText,
            aspectRatio, decisionId, contentRevision, placement,
        } = args;

        await requireProjectActorAccess(projectId, args.actorId, db);
        const item = await db.contentItem.findFirst({
            where: { id: contentItemId, project_id: projectId },
            include: { week_package: true, channel: true }
        });
        if (!item) throw new Error('[PUBLICATION_TASK_NOT_FOUND] Content item was not found in the project');
        await assertOwnedRestMutable(db, { projectId, taskId: contentItemId });

        const boundDecision = decisionId ? await db.artDirectionDecision.findFirst({
            where: { id: decisionId, project_id: projectId, content_item_id: contentItemId, status: 'active', decision: GENERATED_VISUAL_DECISION }
        }) : null;
        assertVisualGenerationGate({
            weekPackageId: item.week_package_id,
            weekApprovalStatus: item.week_package?.approval_status,
            textState: item.text_state,
            acceptedRevision: item.accepted_revision,
            contentRevision: item.content_revision,
            decisionType: boundDecision?.decision,
            decisionSourceRevision: boundDecision?.source_content_revision,
            channelId: item.channel_id,
            channelName: item.channel?.name,
            channelType: item.channel?.type || item.type,
            placement: item.visual_placement || 'feed',
            decisionChannel: boundDecision?.channel,
            decisionPlacement: boundDecision?.placement,
            prompt,
            altText
        });
        let fileUrl = args.fileUrl?.trim() || '';
        let provenance = { ...(args.provenance || {}) } as Record<string, unknown>;
        if (args.fileDataBase64) {
            const buffer = decodeVisualBase64(args.fileDataBase64);
            const metadata = inspectVisualBinary(buffer, args.mimeType);
            const extension = metadata.mime_type === 'image/jpeg' ? '.jpg' : `.${metadata.mime_type.split('/')[1]}`;
            const objectKey = `visual-sources/project-${projectId}/content-${contentItemId}/${metadata.sha256}${extension}`;
            try {
                fileUrl = await storageService.uploadFileFromBuffer(buffer, metadata.mime_type, objectKey);
            } catch (error) {
                await blockVisualStorageIngest(projectId, contentItemId, error);
                throw error;
            }
            if (!isServerResolvableVisualUrl(fileUrl)) {
                const error = new Error('[VISUAL_INGEST_NOT_DURABLE] Managed storage did not return a server-resolvable HTTPS URL');
                await blockVisualStorageIngest(projectId, contentItemId, error);
                throw error;
            }
            await clearVisualStorageIngestBlock(projectId);
            provenance = {
                ...provenance,
                planner_storage: {
                    managed: true,
                    provider: storageService.getProvider(),
                    object_key: objectKey,
                    original_file_name: args.fileName ? path.basename(args.fileName) : `source${extension}`,
                    ...metadata
                }
            };
        } else if (!isServerResolvableVisualUrl(fileUrl)) {
            throw new Error('[VISUAL_SOURCE_BYTES_REQUIRED] Local visual sources must be registered with fileDataBase64 for durable ingestion');
        }

        const record = async (tx: Prisma.TransactionClient) => {
        await lockOwnedPublicationTask(tx, { projectId, taskId: contentItemId });
        await assertOwnedRestMutable(tx, { projectId, taskId: contentItemId });
        const currentItem = await tx.contentItem.findFirst({ where: { id: contentItemId, project_id: projectId } });
        const currentDecision = boundDecision && await tx.artDirectionDecision.findUnique({ where: { id: boundDecision.id } });
        if (!currentItem || currentItem.updated_at.getTime() !== item.updated_at.getTime()
            || !currentDecision || currentDecision.updated_at.getTime() !== boundDecision!.updated_at.getTime()) {
            throw Object.assign(Error('[PUBLICATION_TASK_CHANGED]'), { statusCode: 409 });
        }
        await lockVisualContent(tx,projectId,contentItemId);
        const reassessment=await getVisualReassessment(tx,projectId,contentItemId);
        if(reassessment){
            await assertVisualMutationBeforeRelease(tx,projectId,contentItemId);
            const current=await tx.contentItem.findUniqueOrThrow({where:{id:contentItemId}});
            assertVisualAssessmentBinding(reassessment,reassessment.work_item_id,current,createHash('sha256').update(current.draft_text||'').digest('hex'));
            await assertVisualDecisionBinding(tx,reassessment,projectId,contentItemId,decisionId||null);
        }
        const latestAsset = await tx.imageAsset.findFirst({
            where: { project_id: projectId, content_item_id: contentItemId },
            orderBy: { asset_version: 'desc' },
        });

            const nextVersion = latestAsset ? latestAsset.asset_version + 1 : 1;

        const asset = await tx.imageAsset.create({
            data: {
                project_id: projectId,
                content_item_id: contentItemId,
                decision_id: decisionId || null,
                content_revision: boundDecision?.source_content_revision || contentRevision || 0,
                placement: boundDecision?.placement || placement || null,
                asset_version: nextVersion,
                prompt,
                prompt_version: promptVersion,
                provider,
                model,
                seed,
                alt_text: altText || null,
                aspect_ratio: aspectRatio || null,
                file_url: fileUrl,
                provenance: provenance as Prisma.InputJsonObject,
                status: 'candidate',
            },
        });

            await tx.contentItem.update({ where: { id: contentItemId }, data: { visual_state: 'IN_REVIEW', handoff_state: 'blocked' } });
            const dedupeKey = `visual-review:${asset.id}:${asset.asset_version}`;
            await tx.workItem.upsert({ where: { dedupe_key: dedupeKey }, update: {}, create: {
                project_id: projectId, week_package_id: item.week_package_id, content_item_id: contentItemId,
                item_key: item.item_key || `content:${contentItemId}`, kind: 'visual_review', state: 'available',
                assignee_role: 'visual_reviewer', input_context_version: boundDecision!.source_content_revision,
                dedupe_key: dedupeKey, result_payload: { asset_id: asset.id, decision_id: boundDecision!.id,...(reassessment?{reassessment_generation:reassessment.generation}:{}) }
            } });
            return asset;
        };
        const asset = internalTx ? await record(internalTx)
            : await withOwnedRestMutation(prisma, { projectId, taskId: contentItemId }, record);

        return {
            asset_id: asset.id,
            asset_version: asset.asset_version,
            content_item_id: asset.content_item_id,
            prompt: asset.prompt,
            prompt_version: asset.prompt_version,
            provider: asset.provider,
            model: asset.model,
            seed: asset.seed,
            alt_text: asset.alt_text,
            aspect_ratio: asset.aspect_ratio,
            file_url: asset.file_url,
            status: asset.status,
        };
    }

    /**
     * Review an image asset candidate (approve or reject).
     */
    async reviewImageAsset(args: ReviewImageAssetArgs, internalTx?: Prisma.TransactionClient) {
        const db=internalTx||prisma;
        const { projectId, actorId, assetId, decision, reason, qaReport } = args;
        await requireProjectActorAccess(projectId, actorId, db);

        let asset = await db.imageAsset.findFirst({
            where: { id: assetId, project_id: projectId },
            include: { content_item: true, decision: true },
        });

        if (!asset) {
            throw new Error(`ImageAsset ${assetId} not found`);
        }

        await assertOwnedRestMutable(db, { projectId, taskId: asset.content_item_id });
        if (decision === 'approved' && (!asset.decision || asset.content_revision !== asset.content_item.accepted_revision)) {
            throw new Error('[STALE_VISUAL_ASSET] Asset is not bound to the current accepted decision and revision');
        }
        const visualContentId=asset.content_item_id;
        const observedAssetUpdatedAt=asset.updated_at.getTime();
        const observedContentUpdatedAt=asset.content_item.updated_at.getTime();
        const record = async (tx: Prisma.TransactionClient) => {
            await lockVisualContent(tx,projectId,visualContentId);
            const current=await tx.imageAsset.findFirst({where:{id:assetId,project_id:projectId},include:{content_item:true,decision:true}});
            if(!current)throw visualReassessmentError('VISUAL_REASSESSMENT_ASSET_MISSING');
            asset=current;
            const reassessment=await getVisualReassessment(tx,projectId,current.content_item_id);
            let reviewWorkId:number|null=null;
            if(reassessment){
                await assertVisualMutationBeforeRelease(tx,projectId,current.content_item_id);
                assertVisualAssessmentBinding(reassessment,reassessment.work_item_id,current.content_item,createHash('sha256').update(current.content_item.draft_text||'').digest('hex'));
                await assertVisualDecisionBinding(tx,reassessment,projectId,current.content_item_id,current.decision_id);
                if(current.content_revision!==reassessment.revision||current.content_item.content_revision!==reassessment.revision||current.content_item.accepted_revision!==reassessment.revision||args.reassessmentGeneration!==reassessment.generation)throw visualReassessmentError('VISUAL_REASSESSMENT_GENERATION_CONFLICT');
                if(!args.workItemId||!args.leaseToken)throw visualReassessmentError('VISUAL_REASSESSMENT_REVIEW_LEASE_REQUIRED');
                const work=await tx.workItem.findFirst({where:{id:args.workItemId,project_id:projectId,content_item_id:current.content_item_id,kind:'visual_review',assignee_role:'visual_reviewer',state:'claimed',lease_actor_id:actorId,lease_token:args.leaseToken,lease_expires_at:{gte:new Date()},input_context_version:reassessment.revision}});
                const payload=work?.result_payload as Prisma.JsonObject|null;
                if(!work||payload?.asset_id!==assetId||payload?.decision_id!==current.decision_id)throw visualReassessmentError('VISUAL_REASSESSMENT_REVIEW_LEASE_REQUIRED');
                if(current.content_item.visual_mode!=='required'||current.decision?.decision_version!==current.content_item.visual_decision_version)throw visualReassessmentError('VISUAL_REASSESSMENT_DECISION_CONFLICT');
                reviewWorkId=work.id;
            }
            const durable = isServerResolvableVisualUrl(asset.file_url);
            if(reassessment&&!durable)throw visualReassessmentError('VISUAL_REASSESSMENT_ASSET_NOT_DURABLE');
            if(current.updated_at.getTime() !== observedAssetUpdatedAt
                || current.content_item.updated_at.getTime() !== observedContentUpdatedAt) {
                throw Object.assign(visualReassessmentError('VISUAL_REASSESSMENT_CAS_CONFLICT'), { statusCode: 409 });
            }
            const reviewed = await tx.imageAsset.update({ where: { id: assetId }, data: {
                status: decision, review_reason: reason || null, qa_report: (qaReport || {}) as Prisma.InputJsonObject,
                reviewed_by: actorId, reviewed_at: new Date()
            } });
            await tx.contentItem.update({ where: { id: asset.content_item_id }, data: decision === 'approved'
                ? { status: durable ? 'ready_for_execution' : asset.content_item.status, selected_asset_id: asset.id, visual_state: 'APPROVED', handoff_state: durable ? 'ready' : 'blocked' }
                : { selected_asset_id: null, visual_state: 'REJECTED', handoff_state: 'blocked' }
            });
            if(reassessment&&reviewWorkId){
                const completed=await tx.workItem.updateMany({where:{id:reviewWorkId,state:'claimed',lease_actor_id:actorId,lease_token:args.leaseToken,lease_expires_at:{gte:new Date()}},data:{state:'completed',lease_actor_id:null,lease_token:null,lease_expires_at:null}});
                if(completed.count!==1)throw visualReassessmentError('VISUAL_REASSESSMENT_REVIEW_LEASE_REQUIRED');
                await tx.workflowEvent.create({data:{project_id:projectId,content_item_id:current.content_item_id,work_item_id:reviewWorkId,actor_id:actorId,command:decision===VisualReviewOutcome.Approved&&durable?VISUAL_REASSESSMENT_COMPLETE:'ba_reject_publication_visual_reassessment_asset',idempotency_key:reassessment.generation+':'+current.id,after_state:{generation:reassessment.generation,asset_id:current.id,decision_id:current.decision_id}}});
            }
            if (decision === 'approved' && durable) await cancelSupersededVisualWork(tx, asset);
            return reviewed;
        };
        const updated = await (internalTx ? record(internalTx) : withOwnedRestMutation(prisma, { projectId, taskId: visualContentId }, record)).catch((error:unknown)=>{
            if(error instanceof Error&&/^\[VISUAL_REASSESSMENT_[A-Z_]+\]/.test(error.message))throw error;
            throw visualReassessmentError('VISUAL_REASSESSMENT_STORAGE_OR_PLACEMENT_CHECK_FAILED');
        });

        return {
            asset_id: updated.id,
            status: updated.status,
            decision,
            reason: reason || null,
            qa_report: qaReport || {},
            handoff_state: decision === 'approved' && isServerResolvableVisualUrl(asset.file_url) ? 'ready' : 'blocked',
        };
    }

    /**
     * List all generated image asset versions for a content item.
     */
    async listImageAssets(args: ListImageAssetsArgs) {
        const { projectId, contentItemId } = args;

        const assets = await prisma.imageAsset.findMany({
            where: { project_id: projectId, content_item_id: contentItemId },
            orderBy: { asset_version: 'desc' },
        });

        return {
            content_item_id: contentItemId,
            assets: assets.map((a) => ({
                asset_id: a.id,
                asset_version: a.asset_version,
                prompt: a.prompt,
                prompt_version: a.prompt_version,
                provider: a.provider,
                model: a.model,
                seed: a.seed,
                alt_text: a.alt_text,
                aspect_ratio: a.aspect_ratio,
                status: a.status,
                created_at: a.created_at.toISOString(),
            })),
        };
    }
}

export const imageAssetService = new ImageAssetService();
export default imageAssetService;
