import prisma from '../db';
import {runVerifiedDzenLifecycle,type DzenLifecyclePorts} from './dzen_verified_lifecycle';
import {claimDzenSend,freezeDzenClaim,readDzenClaim} from './dzen_publication_claim';
import {dzenSnapshot,requireDzenClaimCurrent,type DzenSendClaim,type DzenTaskScope} from './dzen_publication_snapshot';
import {persistVerifiedDzenFact} from './dzen_publication_fact';
import {deliverDzenViaRemoteAdapter,type DzenRemoteDeliveryResult} from './dzen_remote_delivery.client';
import {DzenGuardError} from './dzen_verification_contract';
import {DzenEditorInspectionError} from './dzen_editor_diagnostic';
import {authorizeDzenContinuation} from './dzen_continuation_authorization';
function ports(scope:DzenTaskScope,key:string,continuePreSubmit=false):DzenLifecyclePorts<DzenSendClaim,DzenRemoteDeliveryResult>{
    async function execute(claim:DzenSendClaim,verifyExisting:boolean){
        const snapshot=await dzenSnapshot(prisma,scope,claim.approvalId);requireDzenClaimCurrent(claim,snapshot);
        const isPost=snapshot.task.visual_placement==='post'||snapshot.task.visual_placement==='feed';
        const text=snapshot.task.draft_text??'';const title=isPost?undefined:text.split(/\r?\n/,1)[0]?.replace(/^#+\s*/,'').trim();
        const params={projectId:scope.projectId,taskId:scope.taskId,channel:{id:claim.channelId,type:snapshot.channel.type,config:snapshot.channelConfig},
            placement:isPost?'post' as const:'article' as const,title,text,imageUrl:snapshot.asset?.file_url??undefined,imageSha256:claim.mediaSha256??undefined,
            idempotencyKey:claim.idempotencyKey,attemptId:claim.attemptId,revision:claim.revision,jobId:claim.jobId};
        if(continuePreSubmit){
            let originalTraceSha256:string|undefined;
            try{return await deliverDzenViaRemoteAdapter(params,{verifyExisting:true});}
            catch(error:unknown){if(!(error instanceof DzenEditorInspectionError)||!error.originalTraceSha256)throw error;originalTraceSha256=error.originalTraceSha256;}
            const continuation=await authorizeDzenContinuation(claim,originalTraceSha256);
            return deliverDzenViaRemoteAdapter(params,{verifyExisting:true,continuation});
        }
        return deliverDzenViaRemoteAdapter(params,{verifyExisting});
    }
    return{claim:()=>claimDzenSend(scope,key),deliver:claim=>execute(claim,false),verify:claim=>execute(claim,true),complete:persistVerifiedDzenFact,freeze:freezeDzenClaim};
}
export async function publishVerifiedDzenTask(scope:DzenTaskScope,idempotencyKey:string){
    try{return await runVerifiedDzenLifecycle(ports(scope,idempotencyKey));}
    catch(error:unknown){
        const code=error instanceof Error?/^\[((?:DZEN_|OWNER_)[A-Z0-9_]+)\]/.exec(error.message)?.[1]:undefined;
        const reason=code??'DZEN_CLAIM_UNAVAILABLE';
        console.warn(JSON.stringify({event:'dzen_send_blocked',projectId:scope.projectId,taskId:scope.taskId,code:reason,retryAllowed:false}));
        return{outcome:'blocked' as const,reason,retryAllowed:false,operatorDiagnostic:{code:reason,
            ...(error instanceof DzenGuardError?{guardFailures:error.failures}:{}),
            summary:'Planner could not establish an eligible original Dzen attempt. No additional send was admitted.',
            actions:['Refresh ba_prepare_publication and check the current Owner-approved revision, asset and channel.','Inspect the retained task attempt through Planner; an active or uncertain original attempt permits reconciliation only.'],
            retryAllowed:false as const,reconciliationOnly:true as const}};
    }
}
export async function reconcileVerifiedDzenTask(scope:DzenTaskScope,continuePreSubmit=false){
    const claim=await readDzenClaim(scope);const result=await runVerifiedDzenLifecycle(ports(scope,claim.idempotencyKey,continuePreSubmit),claim);
    return{state:result.outcome==='published'?'VERIFIED':'VERIFICATION_REQUIRED',retryAllowed:false,...result};
}
