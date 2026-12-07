import {Prisma} from '@prisma/client';
import prisma from '../db';
import factService from './publication_fact.service';
import {createOwnerManualFactPolicy} from './owner_manual_fact_policy';
import {ownerManualFactSha,ownerManualPreserved} from './owner_manual_publication_provenance';
import {ownerManualFactReadback} from './owner_manual_publication_readback';
import {OWNER_MANUAL_EVENT,OWNER_MANUAL_EVIDENCE_PREFIX,ownerManualDigest,ownerManualObject} from './owner_manual_publication_contract';
import {ownerManualObjectAliases} from './owner_manual_publication_identity';
import {verifyVkRemotePublication} from './vk_publication_verification.client';
import {ownerObservedPacket,ownerObservedPrincipal,type OwnerObservedScope} from './vk_owner_observed_guard';
import {loadAgentWorkspaceManifest} from './agent_workspace_manifest.service';
import {runOwnedInvocation} from './owned_publication_invocation';
const txOptions={isolationLevel:Prisma.TransactionIsolationLevel.Serializable,maxWait:5000,timeout:20000};
/** Owner association of an already observed object; never adoption of uncertain send/receipt. */
export async function reconcileOwnerObservedVk(input:OwnerObservedScope):Promise<object> {
    const request=ownerManualDigest(input);
    const replay=await prisma.$transaction(async tx=>{
        const principal=await ownerObservedPrincipal(tx,input.projectId);
        const event=await tx.workflowEvent.findFirst({where:{project_id:input.projectId,actor_id:principal.actorId,command:OWNER_MANUAL_EVENT,idempotency_key:input.idempotencyKey},select:{content_item_id:true,after_state:true}});
        if(!event)return null;
        const state=ownerManualObject(event.after_state);
        const fact=await tx.publicationFact.findFirst({where:{project_id:input.projectId,content_item_id:input.taskId}});
        if(event.content_item_id!==input.taskId||state.request_sha256!==request||!fact||state.publication_fact_id!==fact.id
            ||state.publication_fact_sha256!==await ownerManualFactSha(tx,input.projectId,input.taskId))throw Error('[OWNER_NATIVE_IDEMPOTENCY_CONFLICT]');
        return{state:'OWNER_ATTESTED',factId:fact.id,permalink:fact.public_url,retryAllowed:false,receipt_verified:false,replayed:true,...await ownerManualFactReadback(tx,fact)};
    },txOptions);
    if(replay)return replay;
    const initial=await prisma.$transaction(tx=>ownerObservedPacket(tx,input),txOptions);
    const s=initial.state;
    const observed=await verifyVkRemotePublication({projectId:input.projectId,taskId:input.taskId,accountId:s.accountId,revision:s.wireRevision,
        text:s.task.draft_text??'',videoUrl:s.videoUrl,idempotencyKey:s.idempotencyKey,traceId:input.traceId,claimedPublicUrl:initial.identity.publicUrl});
    if(observed.state==='IDENTITY_UNCONFIRMED'||!observed.observed||observed.observed.objectId!==initial.identity.objectId
        ||observed.observed.publicUrl!==initial.identity.publicUrl)throw Error('[OWNER_NATIVE_OBJECT_UNOBSERVED]');
    const confirmedAt=new Date(),proofSha=ownerManualDigest({binding:observed.binding,traceId:input.traceId,observed:observed.observed,at:confirmedAt.toISOString()});
    const provenance={origin:'owner_attested_v1',time_basis:'REGISTERED_NATIVE_CONFIRMATION_TIME',published_at_original:confirmedAt.toISOString(),
        published_at_canonical:confirmedAt.toISOString(),published_at_precision:'milliseconds',revision_binding:'external_object_only',published_revision:null,
        published_revision_body_sha256:null,owner_confirmation_reference:input.ownerConfirmationReference,owner_actor_id:initial.principal.actorId};
    let preserved:Awaited<ReturnType<typeof ownerManualPreserved>>=[];
    let auditId:number|undefined,factIdWritten:number|undefined,factSha:string|null=null,auditSha:string|undefined;
    const newFactEvents:number[]=[];
    const policy=createOwnerManualFactPolicy({
        beforeWrite:async tx=>{
            const current=await ownerObservedPacket(tx,input);
            if(current.scopeSha!==initial.scopeSha||current.principal.actorId!==initial.principal.actorId||Date.now()-confirmedAt.getTime()>60000)throw Error('[OWNER_NATIVE_SCOPE_CHANGED]');
            const key=`owner-manual:${input.projectId}:vk:${initial.identity.objectId}`;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
            if(await tx.workflowEvent.findFirst({where:{project_id:input.projectId,actor_id:initial.principal.actorId,command:OWNER_MANUAL_EVENT,idempotency_key:input.idempotencyKey},select:{id:true}}))throw Error('[OWNER_NATIVE_IDEMPOTENCY_CONFLICT]');
            const aliases=ownerManualObjectAliases('vk',initial.identity.objectId);
            const collision=await tx.$queryRaw<Array<{id:number}>>(Prisma.sql`SELECT f.id FROM planner.publication_facts f JOIN planner.social_channels c ON c.id=f.channel_id AND c.project_id=f.project_id WHERE f.project_id=${input.projectId} AND f.content_item_id<>${input.taskId} AND c.type='vk' AND (f.provider_object_id=${initial.identity.objectId} OR regexp_replace(f.public_url,'[?#].*$','') IN (${Prisma.join(aliases)})) LIMIT 1`);
            if(collision.length)throw Error('[OWNER_NATIVE_OBJECT_CONFLICT]');
            preserved=await ownerManualPreserved(tx,input.projectId,input.taskId);
        },
        afterWrite:async(tx,factId)=>{
            factIdWritten=factId;factSha=await ownerManualFactSha(tx,input.projectId,input.taskId);
            const audit=await tx.workflowEvent.create({data:{project_id:input.projectId,content_item_id:input.taskId,actor_id:initial.principal.actorId,command:OWNER_MANUAL_EVENT,idempotency_key:input.idempotencyKey,
                after_state:{version:1,publication_fact_id:factId,publication_fact_sha256:factSha,request_sha256:request,provenance,
                    canonical_identity:{provider:'vk',object_id:initial.identity.objectId,public_url:initial.identity.publicUrl,account_id:s.accountId,account_linkage:'locally_validated'},
                    trace_id:input.traceId,native_observation_sha256:proofSha,accepted_package_hash:s.packageHash,manifest_checksum:initial.manifest,
                    original_transport_confirmed:false,previous_fact_sha256:null,custody_sha256:ownerManualDigest(preserved)}}});
            auditId=audit.id;auditSha=ownerManualDigest(audit.after_state);
            const events=await tx.workflowEvent.findMany({where:{project_id:input.projectId,content_item_id:input.taskId,command:'publication_fact.created'},select:{id:true}});
            newFactEvents.push(...events.filter(e=>!preserved.some(row=>row.kind==='event'&&row.id===String(e.id))).map(e=>e.id));
        },
        beforeCommit:async tx=>{
            const principal=await ownerObservedPrincipal(tx,input.projectId);
            if(principal.actorId!==initial.principal.actorId||auditId===undefined||!factIdWritten||newFactEvents.length!==1||!factSha
                ||factSha!==await ownerManualFactSha(tx,input.projectId,input.taskId)
                ||(await loadAgentWorkspaceManifest(input.projectId,principal.userId,tx)).checksum!==initial.manifest)throw Error('[OWNER_NATIVE_COMMIT_CHANGED]');
            const audit=await tx.workflowEvent.findUnique({where:{id:auditId},select:{after_state:true}}),a=ownerManualObject(audit?.after_state);
            if(ownerManualDigest(audit?.after_state)!==auditSha||a.publication_fact_id!==factIdWritten||a.publication_fact_sha256!==factSha||a.request_sha256!==request)throw Error('[OWNER_NATIVE_COMMIT_CHANGED]');
            const excluded=new Set([String(auditId),...newFactEvents.map(String)]),after=await ownerManualPreserved(tx,input.projectId,input.taskId);
            const retained=after.filter(row=>(row.kind!=='event'||!excluded.has(row.id))&&(!['metric_work','checkpoint'].includes(row.kind)||preserved.some(p=>p.kind===row.kind&&p.id===row.id)));
            if(ownerManualDigest(retained)!==ownerManualDigest(preserved))throw Error('[OWNER_NATIVE_CUSTODY_CHANGED]');
        }
    });
    const controller=new AbortController();
    const result=await runOwnedInvocation({signal:controller.signal,deadline:Date.now()+20000},()=>factService.record({projectId:input.projectId,taskId:input.taskId,actorId:initial.principal.actorId,
        artifactKind:'video',outcome:'published',publishedAt:confirmedAt.toISOString(),publicUrl:initial.identity.publicUrl,providerObjectId:initial.identity.objectId,
        confirmationMode:'manual',evidence:{type:'manual_note',ref:`${OWNER_MANUAL_EVIDENCE_PREFIX}${request}`},ownerManualPolicy:policy}));
    return{...result,state:'OWNER_ATTESTED',factId:factIdWritten,permalink:initial.identity.publicUrl,retryAllowed:false,receipt_verified:false,original_transport_confirmed:false};
}
