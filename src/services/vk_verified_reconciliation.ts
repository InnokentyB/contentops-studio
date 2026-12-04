import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import prisma from '../db';
import publicationFactService from './publication_fact.service';
import {assertOwnedPublicationMutable,lockOwnedPublicationTask} from './publication_owned_guard';
import {computePublicationPackageHash,extractAssetSha256,UNIFIED_APPROVE_COMMAND} from './unified_publication_contract';
import {extractNormalizedVkAccountId} from './vk_remote_delivery.client';
import {verifyVkRemotePublication,type VkObservedClip} from './vk_publication_verification.client';
import {persistPublicationTrace} from './publication_trace';
type Db=Prisma.TransactionClient|typeof prisma;
interface Scope {projectId:number;taskId:number;actorId:string;traceId:string;claimedPublicUrl?:string}
const approvalSchema=z.object({package_hash:z.string().regex(/^[a-f0-9]{64}$/)});
const factSchema=z.object({publication_fact:z.object({id:z.number().int().positive(),public_url:z.string().url()})});
async function snapshot(db:Db,input:Scope) {
    const task=await db.contentItem.findFirst({where:{id:input.taskId,project_id:input.projectId},include:{channel:true,selected_asset:true,publication_fact:true}});
    if(!task||!task.channel||task.channel.project_id!==input.projectId||task.channel.type!=='vk'||!task.channel.is_active||task.visual_placement!=='clip'
        ||task.status!=='publishing'||task.publication_mode!=='owner_released'||task.text_state!=='accepted'
        ||!task.accepted_revision||task.content_revision!==task.accepted_revision||task.visual_state!=='APPROVED'
        ||!task.selected_asset||task.selected_asset.project_id!==input.projectId||task.selected_asset.content_item_id!==input.taskId
        ||task.selected_asset.status!=='approved'||task.selected_asset.content_revision!==task.accepted_revision
        ||task.publication_fact||task.published_link)throw Error('[VK_RECONCILIATION_SCOPE_CHANGED]');
    const accountId=extractNormalizedVkAccountId(z.record(z.string(),z.unknown()).parse(task.channel.config));
    const mediaSha256=extractAssetSha256(task.selected_asset.provenance);
    if(!accountId||!mediaSha256||!task.selected_asset.file_url)throw Error('[VK_RECONCILIATION_SCOPE_CHANGED]');
    const packageHash=computePublicationPackageHash({projectId:input.projectId,taskId:input.taskId,channelId:task.channel.id,placement:'clip',text:task.draft_text??'',mediaSha256});
    const approval=await db.workflowEvent.findFirst({where:{project_id:input.projectId,content_item_id:input.taskId,command:UNIFIED_APPROVE_COMMAND},orderBy:{id:'desc'},select:{id:true,idempotency_key:true,after_state:true}});
    if(!approval?.idempotency_key||approvalSchema.parse(approval.after_state).package_hash!==packageHash)throw Error('[VK_APPROVED_PACKAGE_CHANGED]');
    if(await db.connectorDispatchJob.findFirst({where:{project_id:input.projectId,content_item_id:input.taskId},select:{id:true}})
        ||await db.workItem.findFirst({where:{project_id:input.projectId,content_item_id:input.taskId,kind:'browser_publish',state:{in:['claimed','queued']}},select:{id:true}}))throw Error('[VK_OTHER_LIFECYCLE_HELD]');
    return{task,accountId,packageHash,mediaSha256,approval,revision:task.accepted_revision,videoUrl:task.selected_asset.file_url,idempotencyKey:approval.idempotency_key};
}
/** Registered-adapter proof only, followed by the real canonical writer under original package/owner locks. */
export async function reconcileVerifiedVkPublication(input:Scope):Promise<{state:'VERIFIED'|'NEEDS_OWNER_ATTESTATION'|'IDENTITY_UNCONFIRMED';retryAllowed:false;factId?:number;permalink?:string;receipt_verified?:true;observed?:VkObservedClip;traceId?:string}> {
    const initial=await snapshot(prisma,input);
    const verified=await verifyVkRemotePublication({projectId:input.projectId,taskId:input.taskId,accountId:initial.accountId,
        revision:initial.revision,text:initial.task.draft_text??'',videoUrl:initial.videoUrl,
        idempotencyKey:initial.idempotencyKey,traceId:input.traceId,claimedPublicUrl:input.claimedPublicUrl});
    if(verified.state!=='VERIFIED'){
        await prisma.workflowEvent.create({data:{project_id:input.projectId,content_item_id:input.taskId,actor_id:input.actorId,
            command:'ba_reconcile_publication.verification',after_state:{trace_id:input.traceId,accepted_package_hash:initial.packageHash,
                result:verified.state,retry_allowed:false,fact_created:false,...(verified.observed?{observed:{objectId:verified.observed.objectId,publicUrl:verified.observed.publicUrl}}:{})}}});
        return{state:verified.state,retryAllowed:false as const,traceId:input.traceId,...(verified.observed?{observed:verified.observed}:{})};
    }
    const receipt=verified.receipt;
    if(!receipt)throw Error('[VK_VERIFICATION_PROOF_INVALID]');
    const proofHash=createHash('sha256').update(JSON.stringify({binding:verified.binding,traceId:input.traceId,receipt,timestampBasis:verified.timestampBasis})).digest('hex');
    const result=await publicationFactService.record({projectId:input.projectId,taskId:input.taskId,actorId:input.actorId,
        artifactKind:'video',outcome:'published',publicUrl:receipt.publicUrl,providerObjectId:receipt.objectId,
        publishedAt:receipt.publishedAt,confirmationMode:'reconciled',evidence:{type:'api',ref:`vk-registered-verification:sha256:${proofHash}`},
        utmStatus:'not_applicable',note:'Provider object confirmed against retained original submit identity; timestamp basis: confirmation_time.',
        beforeWrite:async tx=>{
            await lockOwnedPublicationTask(tx,input);await assertOwnedPublicationMutable(tx,input);
            const objectLock=`vk-native:${input.projectId}:${initial.accountId}:${receipt.objectId}`;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${objectLock},0))::text`;
            if(await tx.publicationFact.findFirst({where:{project_id:input.projectId,content_item_id:{not:input.taskId},
                channel:{type:'vk'},OR:[{provider_object_id:receipt.objectId},{public_url:{in:[receipt.publicUrl,receipt.publicUrl.replace('vk.com','vk.ru')]}}]},select:{id:true}}))throw Error('[VK_PUBLICATION_OBJECT_CONFLICT]');
            const user=/^user:([1-9]\d*)$/.exec(input.actorId);
            const member=user?await tx.projectMember.findUnique({where:{project_id_user_id:{project_id:input.projectId,user_id:Number(user[1])}},select:{role:true,user:{select:{is_demo:true}}}}):null;
            if(!member||member.role!=='owner'||member.user.is_demo)throw Error('[OWNER_REQUIRED]');
            const current=await snapshot(tx,input);
            if(current.packageHash!==initial.packageHash||current.approval.id!==initial.approval.id
                ||current.task.updated_at.getTime()!==initial.task.updated_at.getTime()
                ||current.task.channel?.updated_at.getTime()!==initial.task.channel?.updated_at.getTime()
                ||current.task.selected_asset?.updated_at.getTime()!==initial.task.selected_asset?.updated_at.getTime()
                ||Date.now()-Date.parse(receipt.publishedAt)>60000)throw Error('[VK_RECONCILIATION_SCOPE_CHANGED]');
            const channel=initial.task.channel,asset=initial.task.selected_asset;
            if(!channel||!asset)throw Error('[VK_RECONCILIATION_SCOPE_CHANGED]');
            const c=await tx.socialChannel.updateMany({where:{id:channel.id,project_id:input.projectId,type:'vk',is_active:true,updated_at:channel.updated_at},data:{updated_at:channel.updated_at}});
            const a=await tx.imageAsset.updateMany({where:{id:asset.id,project_id:input.projectId,content_item_id:input.taskId,status:'approved',updated_at:asset.updated_at},data:{updated_at:asset.updated_at}});
            if(c.count!==1||a.count!==1)throw Error('[VK_RECONCILIATION_SCOPE_CHANGED]');
        },
        afterWrite:async(tx,factId)=>{
            await persistPublicationTrace(tx,{version:1,projectId:input.projectId,taskId:input.taskId,traceId:input.traceId,
                at:new Date().toISOString(),event:'receipt_verified',elapsedMs:0,httpStatus:200});
            await tx.workflowEvent.create({data:{project_id:input.projectId,content_item_id:input.taskId,actor_id:input.actorId,
                command:'ba_reconcile_publication',idempotency_key:`vk-verified:${input.traceId}`,
                after_state:{resolution:'registered_native_verified',fact_id:factId,trace_id:input.traceId,provider_object_id:receipt.objectId,
                    accepted_package_hash:initial.packageHash,proof_sha256:proofHash,timestamp_basis:'confirmation_time',retry_allowed:false}}});
        }});
    const fact=factSchema.parse(result).publication_fact;
    if(fact.public_url!==receipt.publicUrl)throw Error('[VK_CANONICAL_FACT_READBACK_MISMATCH]');
    return{state:'VERIFIED' as const,retryAllowed:false as const,factId:fact.id,permalink:fact.public_url,receipt_verified:true};
}
