import {createHash} from 'node:crypto';
import {z} from 'zod';
import prisma from '../db';
import publicationFactService from './publication_fact.service';
import {lockOwnedPublicationTask} from './publication_owned_guard';
import {dzenSnapshot,requireDzenClaimCurrent,dzenClaimSchema,type DzenSendClaim} from './dzen_publication_snapshot';
import {DZEN_CLAIM_COMMAND} from './dzen_publication_claim';
import type {DzenRemoteDeliveryResult} from './dzen_remote_delivery.client';
import type {UnifiedDispatchOutcome} from './unified_publication.service';
import {dzenCanonicalFactHash,verifiedDzenFactReadback} from './dzen_publication_readback';
const resultSchema=z.object({publication_fact:z.object({id:z.number().int().positive(),public_url:z.string().url()})});
/** Only fresh registered native proof reaches the real canonical writer, under the retained original claim. */
export async function persistVerifiedDzenFact(claim:DzenSendClaim,result:DzenRemoteDeliveryResult):Promise<UnifiedDispatchOutcome>{
    const receipt=result.receipt;const now=Date.now();
    if(!receipt.verification||Math.abs(now-Date.parse(receipt.verification.observedAt))>60000||receipt.attemptId!==claim.attemptId)throw Error('[DZEN_FRESH_PROOF_REQUIRED]');
    const existing=await prisma.publicationFact.findFirst({where:{project_id:claim.projectId,content_item_id:claim.taskId}});
    if(existing){
        const evidence=await prisma.workflowEvent.findFirst({where:{project_id:claim.projectId,content_item_id:claim.taskId,command:'dzen.verified_publication',idempotency_key:`dzen-verified:${claim.attemptId}`},select:{id:true}});
        const readback=await verifiedDzenFactReadback(prisma,existing);
        if(!evidence||existing.outcome!=='published'||existing.public_url!==receipt.publicUrl||existing.provider_object_id!==receipt.objectId||readback.receipt_verified!==true)throw Error('[DZEN_CANONICAL_FACT_CONFLICT]');
        return{outcome:'published',factId:existing.id,permalink:existing.public_url,retryAllowed:false,receipt_verified:true};
    }
    const initial=await dzenSnapshot(prisma,claim,claim.approvalId);requireDzenClaimCurrent(claim,initial);
    const proofHash=createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
    const recorded=await publicationFactService.record({projectId:claim.projectId,taskId:claim.taskId,actorId:claim.actorId,
        artifactKind:initial.task.visual_placement==='post'||initial.task.visual_placement==='feed'?'post':'article',outcome:'published',
        publicUrl:receipt.publicUrl,providerObjectId:receipt.objectId,publishedAt:receipt.publishedAt,confirmationMode:'automatic',
        evidence:{type:'api',ref:`dzen-registered-native:sha256:${proofHash}`},utmStatus:'not_applicable',
        note:'Exact original Dzen object, accepted body and bound native image verified; timestamp basis: confirmation_time.',
        beforeWrite:async tx=>{
            await lockOwnedPublicationTask(tx,claim);const current=await dzenSnapshot(tx,claim,claim.approvalId);requireDzenClaimCurrent(claim,current);
            if(current.task.publication_fact||current.task.published_link||current.task.status!=='publishing'
                ||current.task.updated_at.getTime()!==initial.task.updated_at.getTime()
                ||current.channel.updated_at.getTime()!==initial.channel.updated_at.getTime()
                ||current.asset?.updated_at.getTime()!==initial.asset?.updated_at.getTime()
                ||Math.abs(Date.now()-Date.parse(receipt.verification.observedAt))>60000)throw Error('[DZEN_PACKAGE_CHANGED_DURING_VERIFICATION]');
            const event=await tx.workflowEvent.findFirst({where:{project_id:claim.projectId,content_item_id:claim.taskId,actor_id:claim.actorId,command:DZEN_CLAIM_COMMAND,idempotency_key:claim.idempotencyKey}});
            if(JSON.stringify(dzenClaimSchema.parse(event?.after_state))!==JSON.stringify(claim))throw Error('[DZEN_ORIGINAL_CLAIM_CHANGED]');
            const attempt=await tx.deliveryAttempt.findFirst({where:{id:claim.attemptId,project_id:claim.projectId,content_item_id:claim.taskId,
                channel_id:claim.channelId,idempotency_key:claim.idempotencyKey,status:{in:['started','uncertain']}},select:{id:true}});
            if(!attempt)throw Error('[DZEN_ORIGINAL_ATTEMPT_REQUIRED]');
            const objectLock=`dzen-native:${claim.projectId}:${claim.accountId}:${receipt.objectId}`;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${objectLock},0))::text`;
            if(await tx.publicationFact.findFirst({where:{project_id:claim.projectId,content_item_id:{not:claim.taskId},OR:[{provider_object_id:receipt.objectId},{public_url:receipt.publicUrl}]},select:{id:true}}))throw Error('[DZEN_OBJECT_ALREADY_BOUND]');
            const c=await tx.socialChannel.updateMany({where:{id:claim.channelId,project_id:claim.projectId,is_active:true,updated_at:initial.channel.updated_at},data:{updated_at:initial.channel.updated_at}});
            if(c.count!==1)throw Error('[DZEN_CHANNEL_CHANGED]');
            if(initial.asset){const a=await tx.imageAsset.updateMany({where:{id:initial.asset.id,project_id:claim.projectId,content_item_id:claim.taskId,status:'approved',updated_at:initial.asset.updated_at},data:{updated_at:initial.asset.updated_at}});if(a.count!==1)throw Error('[DZEN_ASSET_BINDING_CHANGED]');}
        },
        afterWrite:async(tx,factId)=>{
            const updated=await tx.deliveryAttempt.updateMany({where:{id:claim.attemptId,project_id:claim.projectId,content_item_id:claim.taskId,status:{in:['started','uncertain']}},data:{status:'delivered',actual_published_at:new Date(receipt.publishedAt),error_message:null}});
            if(updated.count!==1)throw Error('[DZEN_ATTEMPT_COMPLETION_CONFLICT]');
            const canonical=await tx.publicationFact.findUnique({where:{id:factId}});
            if(!canonical)throw Error('[DZEN_CANONICAL_FACT_READBACK_MISMATCH]');
            await tx.workflowEvent.create({data:{project_id:claim.projectId,content_item_id:claim.taskId,actor_id:claim.actorId,command:'dzen.verified_publication',
                idempotency_key:`dzen-verified:${claim.attemptId}`,after_state:{attempt_id:claim.attemptId,fact_id:factId,accepted_revision:claim.revision,
                    accepted_package_hash:claim.packageHash,proof_sha256:proofHash,fact_sha256:dzenCanonicalFactHash(canonical),provider_object_id:receipt.objectId,receipt_verified:true,retry_allowed:false,timestamp_basis:'confirmation_time'}}});
        }});
    const fact=resultSchema.parse(recorded).publication_fact;
    if(fact.public_url!==receipt.publicUrl)throw Error('[DZEN_CANONICAL_FACT_READBACK_MISMATCH]');
    return{outcome:'published',factId:fact.id,permalink:fact.public_url,retryAllowed:false,receipt_verified:true,traceId:result.traceId};
}
