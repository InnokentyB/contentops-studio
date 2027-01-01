import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import prisma from '../db';
import {lockOwnedPublicationTask} from './publication_owned_guard';
import {dzenSnapshot,requireDzenClaimCurrent,type DzenSendClaim} from './dzen_publication_snapshot';
const schema=z.object({protocol:z.literal('dzen-pre-submit-continuation/1'),actorId:z.string().regex(/^user:[1-9]\d*$/),acceptedPackageHash:z.string().regex(/^[a-f0-9]{64}$/),acceptPossibleBlankDraft:z.literal(true),originalTraceSha256:z.string().regex(/^[a-f0-9]{64}$/),issuedAt:z.iso.datetime(),expiresAt:z.iso.datetime()}).strict();
const command='dzen.pre_submit_continuation';
/** Owner approval is consumed once per retained attempt, under the canonical task lock. It never rewrites the original claim. */
export async function authorizeDzenContinuation(claim:DzenSendClaim,originalTraceSha256:string){
    return prisma.$transaction(async tx=>{
        await lockOwnedPublicationTask(tx,claim);const current=await dzenSnapshot(tx,claim,claim.approvalId);requireDzenClaimCurrent(claim,current);
        if(current.task.publication_fact||current.task.published_link)throw Error('[DZEN_CANONICAL_FACT_ALREADY_EXISTS]');
        const attempt=await tx.deliveryAttempt.findFirst({where:{id:claim.attemptId,project_id:claim.projectId,content_item_id:claim.taskId,status:'uncertain'},select:{id:true}});
        if(!attempt||await tx.deliveryAttempt.findFirst({where:{project_id:claim.projectId,content_item_id:claim.taskId,id:{not:claim.attemptId},status:{in:['started','uncertain']}},select:{id:true}}))throw Error('[DZEN_OTHER_LIFECYCLE_HELD]');
        const key=`dzen-continuation:${claim.attemptId}`;
        let event=await tx.workflowEvent.findUnique({where:{project_id_actor_id_command_idempotency_key:{project_id:claim.projectId,actor_id:claim.actorId,command,idempotency_key:key}}});
        if(!event){const now=Date.now();const value=schema.parse({protocol:'dzen-pre-submit-continuation/1',actorId:claim.actorId,acceptedPackageHash:claim.packageHash,acceptPossibleBlankDraft:true,originalTraceSha256,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString()});
            event=await tx.workflowEvent.create({data:{project_id:claim.projectId,content_item_id:claim.taskId,actor_id:claim.actorId,command,idempotency_key:key,after_state:value as Prisma.InputJsonValue}});}
        const value=schema.parse(event.after_state);
        if(event.content_item_id!==claim.taskId||value.actorId!==claim.actorId||value.acceptedPackageHash!==claim.packageHash||value.originalTraceSha256!==originalTraceSha256)throw Error('[DZEN_ACCEPTED_PACKAGE_CHANGED]');
        return{...value,authorizationId:event.id};
    },{isolationLevel:'Serializable',maxWait:5000,timeout:15000});
}
