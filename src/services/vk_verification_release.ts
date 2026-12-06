import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import {remoteReleaseProof,remoteReleaseHash,VK_REMOTE_RELEASE_COMMAND} from './vk_remote_release_contract';
import {resolveVkRemoteDeliveryConfig} from './vk_remote_delivery.client';
import {boundaryEventSchema,PUBLICATION_TRACE_COMMAND} from './publication_trace';
import {UNIFIED_APPROVE_COMMAND} from './unified_publication_contract';
type Task=Prisma.ContentItemGetPayload<{include:{channel:true;selected_asset:true;publication_fact:true}}>;
type Scope={projectId:number;taskId:number;traceId:string};
interface VerificationApproval {approval:{id:number;idempotency_key:string;after_state:unknown};sendClaimId:number|null;wireRevision:number}
const legacy=z.object({package_hash:z.string().regex(/^[a-f0-9]{64}$/)});
const claimState=z.object({status:z.literal('publishing'),delivery_method:z.literal('vk_remote_adapter'),target:z.literal('configured_channel')});
function changed():never {throw Error('[VK_APPROVED_PACKAGE_CHANGED]');}
/** Resolve the original immutable sender key; never replace a task send claim with an old unified approval. */
export async function resolveVkVerificationApproval(db:Pick<Prisma.TransactionClient,'workflowEvent'>,input:Scope,task:Task,packageHash:string):Promise<VerificationApproval> {
    const where={project_id:input.projectId,content_item_id:input.taskId};
    const claim=await db.workflowEvent.findFirst({where:{...where,command:'ba_publish_publication_task_claim'},orderBy:{id:'desc'}});
    if(!claim){
        const approval=await db.workflowEvent.findFirst({where:{...where,command:UNIFIED_APPROVE_COMMAND},orderBy:{id:'desc'},select:{id:true,idempotency_key:true,after_state:true}});
        if(!approval?.idempotency_key||!task.accepted_revision||legacy.parse(approval.after_state).package_hash!==packageHash)changed();
        return{approval:{...approval,idempotency_key:approval.idempotency_key},sendClaimId:null,wireRevision:task.accepted_revision};
    }
    if(!claim.idempotency_key||!claimState.safeParse(claim.after_state).success)changed();
    const [release,request]=await Promise.all([
        db.workflowEvent.findFirst({where:{...where,command:VK_REMOTE_RELEASE_COMMAND,id:{lt:claim.id}},orderBy:{id:'desc'}}),
        db.workflowEvent.findFirst({where:{...where,command:PUBLICATION_TRACE_COMMAND,AND:[
            {after_state:{path:['traceId'],equals:input.traceId}},{after_state:{path:['event'],equals:'remote_request'}}]},orderBy:{id:'asc'}}),
    ]);
    const parsed=remoteReleaseProof.safeParse(release?.after_state),boundary=boundaryEventSchema.safeParse(request?.after_state);
    if(!release||!parsed.success||!request||request.id<=claim.id||!boundary.success
        ||boundary.data.event!=='remote_request'||boundary.data.traceId!==input.traceId
        ||boundary.data.projectId!==input.projectId||boundary.data.taskId!==input.taskId)changed();
    const p=parsed.data,asset=task.selected_asset,config=resolveVkRemoteDeliveryConfig();
    if(!asset?.file_url||!config||p.project_id!==input.projectId||p.task_id!==input.taskId||p.channel_id!==task.channel_id
        ||p.content_revision!==task.content_revision||p.accepted_revision!==task.accepted_revision
        ||p.body_sha256!==remoteReleaseHash(task.draft_text??'')||p.selected_asset_id!==asset.id
        ||p.asset_sha256!==z.object({planner_storage:z.object({sha256:z.string()})}).parse(asset.provenance).planner_storage.sha256
        ||p.decision_id!==asset.decision_id||p.decision_version!==task.visual_decision_version||p.placement!=='clip'
        ||p.schedule_at!==task.schedule_at?.toISOString()||p.publish_at!==task.publish_at?.toISOString()
        ||p.asset_url_sha256!==remoteReleaseHash(asset.file_url)||p.account_id!==config.accountId
        ||p.installation_id!==config.installationId||config.projectId!==input.projectId
        ||p.endpoint_sha256!==remoteReleaseHash(config.endpoint))changed();
    // The existing task sender omits revision at the legacy delivery boundary,
    // which uses protocol default1. The accepted revision remains bound above.
    // The verification client must still reproduce the exact persisted trace hash.
    return{approval:{id:release.id,idempotency_key:claim.idempotency_key,after_state:release.after_state},sendClaimId:claim.id,wireRevision:1};
}
