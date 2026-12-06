import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {Prisma, PrismaClient} from '@prisma/client';
import {computePublicationPackageHash, extractAssetSha256} from './unified_publication_contract';
import {boundaryEventSchema} from './publication_trace';
import {lockOwnedPublicationTask, assertOwnedPublicationMutable} from './publication_owned_guard';
import {reconcileAbsentVkRemoteTask} from './vk_remote_delivery.client';

type Scope = {projectId:number; taskId:number; actorId:string};
type Db = Prisma.TransactionClient;
export interface VkAbsenceRecoveryDependencies {
    transaction<T>(work:(tx:Db)=>Promise<T>):Promise<T>;
    remote:typeof reconcileAbsentVkRemoteTask;
}
const command = 'ba_reconcile_publication.absence_recovered';
const object = z.record(z.string(),z.unknown());
const hash = (value:unknown):string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const recoveryCodes=z.enum(['OWNER_REQUIRED','VK_ABSENCE_SCOPE_CHANGED','VK_ABSENCE_OTHER_LIFECYCLE_HELD',
    'VK_ABSENCE_PACKAGE_CHANGED','VK_ABSENCE_TRACE_REQUIRED','VK_ABSENCE_RECEIPT_EXISTS',
    'VK_ABSENCE_STATE_NOT_RECOVERABLE','VK_ABSENCE_APPROVAL_REQUIRED','VK_ABSENCE_PROOF_STALE',
    'VK_ABSENCE_REMOTE_NOT_RESOLVED','VK_ABSENCE_CAS_CONFLICT']);
/** Closed recovery failure; raw provider/dependency errors are never copied to the wire. */
export class VkAbsenceRecoveryError extends Error {
    constructor(readonly code:z.infer<typeof recoveryCodes>){super(`[${code}]`);}
}
function failure(code:z.infer<typeof recoveryCodes>):never {throw new VkAbsenceRecoveryError(code);}
/** Actionable safe projection; retry here always means reconciliation, never another Submit. */
export function vkAbsenceRecoveryError(error:unknown):Record<string,unknown>|null {
    if(!(error instanceof VkAbsenceRecoveryError))return null;
    return{error:error.code,code:error.code,cause:'The original VK publication cannot yet be safely returned for a fresh owner release.',
        action:'Inspect the original trace, current package and registered-adapter reconciliation. Repair the reported state conflict; do not reset status or repeat Publish.',
        retryAllowed:false,submission_permitted:false};
}

async function snapshot(tx:Db, input:Scope) {
    await lockOwnedPublicationTask(tx,input);
    const user=/^user:([1-9]\d*)$/.exec(input.actorId);
    if(!user)failure('OWNER_REQUIRED');
    await tx.$queryRaw`SELECT m.id FROM planner.project_members m JOIN planner.users u ON u.id=m.user_id WHERE m.project_id=${input.projectId} AND m.user_id=${Number(user[1])} FOR SHARE OF m,u`;
    const member=await tx.projectMember.findUnique({where:{project_id_user_id:{project_id:input.projectId,user_id:Number(user[1])}},select:{role:true,user:{select:{is_demo:true}}}});
    if(!member||member.role!=='owner'||member.user.is_demo)failure('OWNER_REQUIRED');
    const task=await tx.contentItem.findFirst({where:{id:input.taskId,project_id:input.projectId},include:{channel:true,selected_asset:true,publication_fact:true}});
    if(!task?.channel||task.channel.type!=='vk'||!task.channel.is_active||task.channel.project_id!==input.projectId
        ||task.publication_fact||task.published_link||task.text_state!=='accepted'||!task.accepted_revision
        ||task.content_revision!==task.accepted_revision||task.handoff_state!=='ready'||task.visual_state!=='APPROVED'
        ||!task.selected_asset||task.selected_asset.status!=='approved'||task.selected_asset.project_id!==input.projectId
        ||task.selected_asset.content_item_id!==input.taskId||task.selected_asset.content_revision!==task.accepted_revision
        ||task.selected_asset.placement!==task.visual_placement)failure('VK_ABSENCE_SCOPE_CHANGED');
    await assertOwnedPublicationMutable(tx,input);
    const parsedQuality=object.safeParse(task.quality_report??{});
    if(!parsedQuality.success)failure('VK_ABSENCE_SCOPE_CHANGED');
    const quality=parsedQuality.data,retirement=object.safeParse(quality.retirement??{});
    if(quality.publication_hold||quality.dzen_publish_claim||quality.dzen_publication_pending
        ||!retirement.success||retirement.data.provider_result_uncertain)failure('VK_ABSENCE_OTHER_LIFECYCLE_HELD');
    const where={project_id:input.projectId,content_item_id:input.taskId};
    if(await tx.deliveryAttempt.findFirst({where,select:{id:true}})
        ||await tx.connectorDispatchJob.findFirst({where,select:{id:true}})
        ||await tx.workItem.findFirst({where:{...where,kind:{in:['browser_publish','provider_publish']},state:{notIn:['completed','cancelled']}},select:{id:true}}))failure('VK_ABSENCE_OTHER_LIFECYCLE_HELD');
    const mediaSha256=extractAssetSha256(task.selected_asset.provenance);
    if(!mediaSha256||!task.draft_text?.trim())failure('VK_ABSENCE_PACKAGE_CHANGED');
    const packageHash=computePublicationPackageHash({projectId:input.projectId,taskId:input.taskId,channelId:task.channel.id,
        placement:task.visual_placement??'feed',text:task.draft_text,mediaSha256});
    const latest=await tx.workflowEvent.findFirst({where:{...where,command:'publication_delivery_trace'},orderBy:{id:'desc'}});
    const boundary=boundaryEventSchema.safeParse(latest?.after_state);
    if(!latest||!boundary.success||boundary.data.projectId!==input.projectId||boundary.data.taskId!==input.taskId
        ||boundary.data.event==='receipt_verified')failure('VK_ABSENCE_TRACE_REQUIRED');
    if(await tx.workflowEvent.findFirst({where:{...where,command:'publication_delivery_trace',after_state:{path:['event'],equals:'receipt_verified'}},select:{id:true}}))failure('VK_ABSENCE_RECEIPT_EXISTS');
    const recovered=await tx.workflowEvent.findFirst({where:{...where,command},orderBy:{id:'desc'}});
    const recovery=object.safeParse(recovered?.after_state);
    if(task.status==='ready_for_execution'&&task.publication_mode==='approval_required'&&recovery.success
        &&recovery.data.package_hash===packageHash&&recovery.data.trace_id===boundary.data.traceId&&recovered&&recovered.id>latest.id){
        return{task,channel:task.channel,asset:task.selected_asset,packageHash,trace:boundary.data,latest,recovered:true as const,proof:null,stamp:''};
    }
    if(task.status!=='publishing'||task.publication_mode!=='owner_released')failure('VK_ABSENCE_STATE_NOT_RECOVERABLE');
    const approval=await tx.workflowEvent.findFirst({where:{...where,command:{in:['ba_approve_publication','ba_release_approved_vk_remote_task']}},orderBy:{id:'desc'}});
    const accepted=object.safeParse(approval?.after_state);
    if(!approval||!accepted.success||approval.id>latest.id)failure('VK_ABSENCE_APPROVAL_REQUIRED');
    if(approval.command==='ba_approve_publication'){
        if(accepted.data.package_hash!==packageHash)failure('VK_ABSENCE_PACKAGE_CHANGED');
    }else{
        if(accepted.data.protocol!=='vk-remote-owner-release/1'||accepted.data.body_sha256!==hashBody(task.draft_text)
            ||accepted.data.selected_asset_id!==task.selected_asset_id||accepted.data.asset_sha256!==mediaSha256
            ||accepted.data.accepted_revision!==task.accepted_revision||accepted.data.channel_id!==task.channel_id)failure('VK_ABSENCE_PACKAGE_CHANGED');
    }
    const prior=await tx.workflowEvent.findFirst({where:{...where,command:'ba_reconcile_publication',id:{gt:latest.id}},orderBy:{id:'desc'}});
    const priorProof=object.safeParse(prior?.after_state);
    const proof=prior&&prior.actor_id===input.actorId&&priorProof.success&&priorProof.data.resolution==='owner_confirmed_absent'
        &&priorProof.data.remote_resolved===true&&['uncertain','prepared'].includes(String(priorProof.data.previous_state))?prior:null;
    if(proof&&[task.updated_at,task.channel.updated_at,task.selected_asset.updated_at].some(date=>date>proof.created_at))failure('VK_ABSENCE_PROOF_STALE');
    if(proof&&await tx.workflowEvent.findFirst({where:{...where,id:{gt:proof.id},command:{in:[
        'ba_approve_publication','ba_release_approved_vk_remote_task','ba_publish_publication_task_claim',
        'ba_publish_publication','publication_delivery_trace']}},select:{id:true}}))failure('VK_ABSENCE_PROOF_STALE');
    return{task,channel:task.channel,asset:task.selected_asset,packageHash,trace:boundary.data,latest,recovered:false as const,proof,
        stamp:hash({task:task.updated_at,channel:task.channel.updated_at,asset:task.selected_asset.updated_at,
            packageHash,revision:task.accepted_revision,assetId:task.selected_asset_id,decision:task.visual_decision_version,
            schedule:task.schedule_at,publish:task.publish_at,approval:approval.id,trace:latest.id})};
}
function hashBody(text:string):string{return createHash('sha256').update(text).digest('hex');}
const result=(previousState:string|null)=>({state:'RECONCILED_ABSENT' as const,retryAllowed:true as const,
    remoteResolved:true as const,previousState,ownerReleaseRequired:true as const});

/** Complete registered-adapter absence reconciliation; never send, manufacture a fact or delete history. */
export async function recoverAbsentVkPublication(input:Scope,deps:VkAbsenceRecoveryDependencies):Promise<ReturnType<typeof result>> {
    const initial=await deps.transaction(tx=>snapshot(tx,input));
    if(initial.recovered)return result('uncertain');
    const prior=object.safeParse(initial.proof?.after_state);
    const remote=initial.proof&&prior.success?{resolved:true,previousState:String(prior.data.previous_state)}:
        await deps.remote({projectId:input.projectId,taskId:input.taskId,channelConfig:object.parse(initial.channel.config)});
    if(!remote.resolved||!['uncertain','prepared'].includes(remote.previousState??''))failure('VK_ABSENCE_REMOTE_NOT_RESOLVED');
    return deps.transaction(async tx=>{
        const current=await snapshot(tx,input);
        if(current.recovered)return result(remote.previousState);
        if(current.stamp!==initial.stamp)failure('VK_ABSENCE_SCOPE_CHANGED');
        // Fence channel/asset edits racing the snapshot; all state writes stay in this transaction.
        const channel=await tx.socialChannel.updateMany({where:{id:current.channel.id,project_id:input.projectId,updated_at:current.channel.updated_at},data:{updated_at:current.channel.updated_at}});
        const asset=await tx.imageAsset.updateMany({where:{id:current.asset.id,project_id:input.projectId,updated_at:current.asset.updated_at},data:{updated_at:current.asset.updated_at}});
        if(channel.count!==1||asset.count!==1)failure('VK_ABSENCE_SCOPE_CHANGED');
        const quality=object.parse(current.task.quality_report??{});
        const previousDelivery=object.parse(quality.publication_task_delivery??{});
        const nextQuality={...quality};delete nextQuality.provider_result_uncertain;
        nextQuality.publication_task_delivery={...previousDelivery,state:'reconciled_absent',trace_id:current.trace.traceId,owner_release_required:true};
        const changed=await tx.contentItem.updateMany({where:{id:input.taskId,project_id:input.projectId,status:'publishing',
            publication_mode:'owner_released',updated_at:current.task.updated_at,published_link:null,publication_fact:{is:null}},
            data:{status:'ready_for_execution',publication_mode:'approval_required',quality_report:nextQuality as Prisma.InputJsonValue}});
        if(changed.count!==1)failure('VK_ABSENCE_CAS_CONFLICT');
        await tx.workflowEvent.create({data:{...{project_id:input.projectId,content_item_id:input.taskId,actor_id:input.actorId},
            command,idempotency_key:`absence:${current.trace.traceId}`,before_state:{status:current.task.status,
                publication_mode:current.task.publication_mode,publication_task_delivery:{state:'provider_result_uncertain'},
                provider_result_uncertain:Boolean(quality.provider_result_uncertain)},
            after_state:{protocol:'vk-absence-recovery/1',resolution:'owner_confirmed_absent',remote_resolved:true,
                previous_state:remote.previousState,source_reconciliation_event_id:current.proof?.id??null,
                trace_id:current.trace.traceId,package_hash:current.packageHash,owner_release_required:true}}});
        return result(remote.previousState);
    });
}

/** Production dependencies preserve serializable transactions and the registered remote route. */
export function vkAbsenceRecoveryDependencies(db:PrismaClient):VkAbsenceRecoveryDependencies {
    return{transaction:work=>db.$transaction(work,{isolationLevel:'Serializable',maxWait:5000,timeout:15000}),remote:reconcileAbsentVkRemoteTask};
}
