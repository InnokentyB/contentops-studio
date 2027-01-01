import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import prisma from '../db';
import {lockOwnedPublicationTask} from './publication_owned_guard';
import {dzenSnapshot,dzenClaimSchema,type DzenSendClaim,type DzenTaskScope} from './dzen_publication_snapshot';
import type {DzenFreezeEvidence} from './dzen_verified_lifecycle';
export const DZEN_CLAIM_COMMAND='dzen.verified_send_claim';
/** One row lock serializes all sends; any original attempt means reconciliation-only, even for a fresh key. */
export async function claimDzenSend(scope:DzenTaskScope,idempotencyKey:string){
    return prisma.$transaction(async tx=>{
        await lockOwnedPublicationTask(tx,scope);const snapshot=await dzenSnapshot(tx,scope);
        if(snapshot.task.publication_fact)return{previous:{outcome:snapshot.task.publication_fact.outcome==='published'?'published' as const:'blocked' as const,
            ...(snapshot.task.publication_fact.outcome!=='published'?{reason:'DZEN_CANONICAL_FACT_ALREADY_EXISTS'}:{}),factId:snapshot.task.publication_fact.id,permalink:snapshot.task.publication_fact.public_url,retryAllowed:false}};
        const history=await tx.deliveryAttempt.findFirst({where:{project_id:scope.projectId,content_item_id:scope.taskId},select:{id:true,status:true}});
        if(history)return{previous:{outcome:history.status==='failed'?'blocked' as const:'uncertain_after_submit' as const,reason:history.status==='failed'?'DZEN_PRE_SUBMIT_RECOVERY_REQUIRED':'DZEN_RECONCILIATION_REQUIRED',retryAllowed:false}};
        const attempt=await tx.deliveryAttempt.create({data:{project_id:scope.projectId,content_item_id:scope.taskId,channel_id:snapshot.channel.id,mode:'automatic',status:'started',attempt_number:1,idempotency_key:idempotencyKey}});
        const claim=dzenClaimSchema.parse({projectId:scope.projectId,taskId:scope.taskId,actorId:scope.actorId,attemptId:attempt.id,jobId:randomUUID(),revision:snapshot.revision,channelId:snapshot.channel.id,
            assetId:snapshot.asset?.id??null,mediaSha256:snapshot.mediaSha256,packageHash:snapshot.packageHash,approvalId:snapshot.approval.id,
            accountId:snapshot.accountId,installationId:snapshot.installationId,idempotencyKey});
        await tx.workflowEvent.create({data:{project_id:scope.projectId,content_item_id:scope.taskId,actor_id:scope.actorId,command:DZEN_CLAIM_COMMAND,
            idempotency_key:idempotencyKey,after_state:claim as Prisma.InputJsonValue}});
        await tx.contentItem.update({where:{id:scope.taskId},data:{status:'publishing'}});
        return{claim};
    },{isolationLevel:'Serializable',maxWait:5000,timeout:15000});
}
export async function readDzenClaim(scope:DzenTaskScope):Promise<DzenSendClaim>{
    await dzenSnapshot(prisma,scope);
    const event=await prisma.workflowEvent.findFirst({where:{project_id:scope.projectId,content_item_id:scope.taskId,actor_id:scope.actorId,command:DZEN_CLAIM_COMMAND},orderBy:{id:'desc'}});
    const parsed=dzenClaimSchema.safeParse(event?.after_state);if(!parsed.success)throw Error('[DZEN_ORIGINAL_CLAIM_REQUIRED] No retained original Dzen claim is available; inspect the task without sending.');
    const claim=parsed.data;
    if(claim.projectId!==scope.projectId||claim.taskId!==scope.taskId||claim.actorId!==scope.actorId)throw Error('[DZEN_ORIGINAL_CLAIM_REQUIRED]');
    return claim;
}
export async function freezeDzenClaim(claim:DzenSendClaim,reason:string,evidence?:DzenFreezeEvidence):Promise<void>{
    await prisma.$transaction(async tx=>{
        await lockOwnedPublicationTask(tx,claim);
        await tx.deliveryAttempt.updateMany({where:{id:claim.attemptId,project_id:claim.projectId,content_item_id:claim.taskId,status:{in:['started','uncertain']}},data:{status:evidence?.failedBeforeSubmit?'failed':'uncertain',error_message:reason}});
        await tx.workflowEvent.upsert({where:{project_id_actor_id_command_idempotency_key:{project_id:claim.projectId,actor_id:claim.actorId,command:'dzen.verification_required',idempotency_key:`dzen-uncertain:${claim.attemptId}`}},
            create:{project_id:claim.projectId,content_item_id:claim.taskId,actor_id:claim.actorId,command:'dzen.verification_required',idempotency_key:`dzen-uncertain:${claim.attemptId}`,
                after_state:{attempt_id:claim.attemptId,accepted_package_hash:claim.packageHash,reason,retry_allowed:false,
                    failed_before_submit:Boolean(evidence?.failedBeforeSubmit),...(evidence?.traceId?{trace_id:evidence.traceId}:{}),...(evidence?.diagnostic?{diagnostic:evidence.diagnostic}:{})}},update:{}});
    });
}
