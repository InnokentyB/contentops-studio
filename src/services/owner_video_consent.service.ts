import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {RemotePrincipal} from '../mcp/remote-auth';
import {ownerVideoConsentInput,OWNER_VIDEO_CONSENT_COMMAND} from './owner_video_consent_contract';
import {currentMediaSnapshot,mediaUploadOwner} from './media_upload_repository';
import {mediaUploadRow,mediaDigest} from './media_upload_contract';
import {getVisualReassessment,VisualReviewOutcome} from './visual_reassessment_binding';
import type {ReviewImageAssetArgs} from './image_asset.service';
export interface OwnerVideoConsentDependencies{
    transaction<T>(work:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>;
    manifest(projectId:number,userId:number,tx:Prisma.TransactionClient):Promise<string>;
    review(tx:Prisma.TransactionClient,args:ReviewImageAssetArgs):Promise<unknown>;
}
const storageSchema=z.object({planner_storage:z.object({managed:z.literal(true),mime_type:z.literal('video/mp4'),sha256:z.string(),byte_size:z.number().int().positive().max(52428800)})});
/** Owner consent for exactly one ingested video; cannot upload, accept text, release or send. */
export async function approveOwnerVideo(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined,deps:OwnerVideoConsentDependencies):Promise<Record<string,unknown>>{
    const args=ownerVideoConsentInput.parse(raw),requestHash=mediaDigest(JSON.stringify(args));
    return deps.transaction(async tx=>{
        const userId=await mediaUploadOwner(tx,args.projectId,principal),actorId=`user:${userId}`;
        const snapshot=await currentMediaSnapshot(tx,args.projectId,args.taskId);
        await tx.$queryRaw`SELECT id FROM planner.image_assets WHERE id=${args.assetId} AND project_id=${args.projectId} AND content_item_id=${args.taskId} FOR UPDATE`;
        const asset=await tx.imageAsset.findFirst({where:{id:args.assetId,project_id:args.projectId,content_item_id:args.taskId}});
        const metadata=storageSchema.safeParse(asset?.provenance);
        const uploads=await tx.$queryRaw<unknown[]>`SELECT * FROM planner.media_uploads WHERE id=${args.expectedUploadId} AND project_id=${args.projectId} AND task_id=${args.taskId} AND asset_id=${args.assetId} AND state='completed' FOR SHARE`;
        const upload=mediaUploadRow.safeParse(uploads[0]);
        if(!asset||!metadata.success||!upload.success)throw Error('[OWNER_VIDEO_SOURCE_MISMATCH]');
        const binary=metadata.data.planner_storage;
        if(snapshot.channelId!==args.expectedChannelId||snapshot.revision!==args.expectedAcceptedRevision||snapshot.bodySha256!==args.expectedBodySha256
            ||snapshot.decisionId!==args.expectedDecisionId||snapshot.decisionVersion!==args.expectedDecisionVersion
            ||asset.content_revision!==snapshot.revision||asset.decision_id!==snapshot.decisionId||asset.placement!==snapshot.placement
            ||asset.asset_version!==args.expectedAssetVersion||mediaDigest(asset.file_url??'')!==args.expectedFileUrlSha256
            ||binary.sha256!==args.expectedAssetSha256||binary.sha256!==upload.data.sha256||binary.byte_size!==upload.data.byte_size
            ||JSON.stringify(upload.data.snapshot)!==JSON.stringify(snapshot)
            ||await deps.manifest(args.projectId,userId,tx)!==args.expectedManifestChecksum)throw Error('[OWNER_VIDEO_PACKAGE_CHANGED]');
        const prior=await tx.workflowEvent.findFirst({where:{project_id:args.projectId,actor_id:actorId,command:OWNER_VIDEO_CONSENT_COMMAND,idempotency_key:args.idempotencyKey}});
        const before=z.object({request_hash:z.string()}).safeParse(prior?.before_state);
        if(prior){
            if(!before.success||before.data.request_hash!==requestHash)throw Error('[OWNER_VIDEO_IDEMPOTENCY_CONFLICT]');
            const task=await tx.contentItem.findFirst({where:{id:args.taskId,project_id:args.projectId}});
            if(asset.status!=='approved'||task?.selected_asset_id!==asset.id||task.visual_state!=='APPROVED')throw Error('[OWNER_VIDEO_PACKAGE_CHANGED]');
            return{approved:true,asset_id:asset.id,task_id:args.taskId,review_event_id:prior.id,replayed:true,released:false,published:false};
        }
        if(asset.status!=='candidate')throw Error('[OWNER_VIDEO_CANDIDATE_REQUIRED]');
        await tx.$queryRaw`SELECT id FROM planner.work_items WHERE project_id=${args.projectId} AND content_item_id=${args.taskId} AND kind IN ('visual_review','visual_generate','visual_source_collect','art_direction') FOR UPDATE`;
        const competing=await tx.workItem.findFirst({where:{project_id:args.projectId,content_item_id:args.taskId,state:'claimed',kind:{in:['visual_review','visual_generate','visual_source_collect','art_direction']}}});
        if(competing)throw Error('[OWNER_VIDEO_REVIEW_BUSY]');
        const work=await tx.workItem.findFirst({where:{project_id:args.projectId,content_item_id:args.taskId,kind:'visual_review',assignee_role:'visual_reviewer',
            input_context_version:snapshot.revision,result_payload:{path:['asset_id'],equals:asset.id},state:{in:['available','claimed']}},orderBy:{id:'desc'}});
        const payload=z.object({asset_id:z.number(),decision_id:z.number()}).safeParse(work?.result_payload);
        if(!work||!payload.success||payload.data.decision_id!==snapshot.decisionId)throw Error('[OWNER_VIDEO_REVIEW_WORK_REQUIRED]');
        if(work.state!=='available')throw Error('[OWNER_VIDEO_REVIEW_BUSY]');
        const lease=randomUUID(),expiry=new Date(Date.now()+300000);
        const claim=await tx.workItem.updateMany({where:{id:work.id,state:'available'},data:{state:'claimed',lease_actor_id:actorId,lease_token:lease,lease_expires_at:expiry}});
        if(claim.count!==1)throw Error('[OWNER_VIDEO_REVIEW_BUSY]');
        const reassessment=await getVisualReassessment(tx,args.projectId,args.taskId);
        if(!reassessment){
            const finish=await tx.workItem.updateMany({where:{id:work.id,state:'claimed',lease_actor_id:actorId,lease_token:lease},data:{state:'completed',lease_actor_id:null,lease_token:null,lease_expires_at:null}});
            if(finish.count!==1)throw Error('[OWNER_VIDEO_REVIEW_BUSY]');
        }
        await deps.review(tx,{projectId:args.projectId,actorId,assetId:asset.id,decision:VisualReviewOutcome.Approved,reason:args.approvalReference,
            qaReport:{collection_mode:'explicit_owner_attestation',owner_approved_video_and_caption:true,body_sha256:snapshot.bodySha256,asset_sha256:binary.sha256},
            ...(reassessment?{workItemId:work.id,leaseToken:lease,reassessmentGeneration:reassessment.generation}:{})});
        const event=await tx.workflowEvent.create({data:{project_id:args.projectId,content_item_id:args.taskId,work_item_id:work.id,actor_id:actorId,
            command:OWNER_VIDEO_CONSENT_COMMAND,idempotency_key:args.idempotencyKey,before_state:{request_hash:requestHash,approval_reference:args.approvalReference},
            after_state:{protocol:'owner-video-review/1',upload_id:upload.data.id,asset_id:asset.id,asset_version:asset.asset_version,asset_sha256:binary.sha256,
                file_url_sha256:args.expectedFileUrlSha256,...snapshot,manifest_checksum:args.expectedManifestChecksum,released:false,published:false}}});
        return{approved:true,asset_id:asset.id,task_id:args.taskId,review_event_id:event.id,replayed:false,released:false,published:false};
    });
}
/** Production implementation keeps review, queue completion and consent audit in one serializable transaction. */
export async function approveOwnerVideoWithPrisma(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
    const[{default:db},{default:assets},{loadAgentWorkspaceManifest}]=await Promise.all([import('../db'),import('./image_asset.service'),import('./agent_workspace_manifest.service')]);
    return approveOwnerVideo(raw,principal,{transaction:work=>db.$transaction(work,{isolationLevel:'Serializable',maxWait:5000,timeout:15000}),
        manifest:async(projectId,userId,tx)=>(await loadAgentWorkspaceManifest(projectId,userId,tx)).checksum,
        review:(tx,args)=>assets.reviewImageAsset(args,tx)});
}
