import type {UnifiedDispatchOutcome} from './unified_publication.service';
import {RemotePublicationError,type DeliveryDiagnostic} from './publication_trace';
import {DzenGuardError} from './dzen_verification_contract';
import {DzenEditorInspectionError,DzenRetainedDraftError} from './dzen_editor_diagnostic';
export interface DzenFreezeEvidence {traceId?:string;diagnostic?:DeliveryDiagnostic;failedBeforeSubmit:boolean}
export interface DzenLifecyclePorts<Claim,Result> {
    claim():Promise<{claim:Claim;previous?:never}|{previous:UnifiedDispatchOutcome;claim?:never}>;
    deliver(claim:Claim):Promise<Result>;
    verify(claim:Claim):Promise<Result>;
    complete(claim:Claim,result:Result):Promise<UnifiedDispatchOutcome>;
    freeze(claim:Claim,reason:string,evidence?:DzenFreezeEvidence):Promise<void>;
}
/** Original durable claim is retained on every unknown result; reconciliation has no send path. */
export async function runVerifiedDzenLifecycle<Claim,Result>(ports:DzenLifecyclePorts<Claim,Result>,reconcileClaim?:Claim):Promise<UnifiedDispatchOutcome> {
    let claim:Claim;
    if(reconcileClaim!==undefined)claim=reconcileClaim;
    else{const result=await ports.claim();if(result.previous)return result.previous;claim=result.claim;}
    let received=false;
    try{
        const result=await(reconcileClaim!==undefined?ports.verify(claim):ports.deliver(claim));received=true;
        return await ports.complete(claim,result);
    }catch(error:unknown){
        const text=error instanceof Error?error.message:'';
        const closed=/^\[(DZEN_[A-Z0-9_]+)(?::[A-Z0-9_]+)?\]/.exec(text)?.[1];
        const telemetry=error instanceof RemotePublicationError?{traceId:error.traceId,...(error.diagnostic?{diagnostic:error.diagnostic}:{})}:{};
        const diagnostic=error instanceof RemotePublicationError?error.diagnostic:undefined;
        const localPreflight=Boolean(closed&&['DZEN_TITLE_REQUIRED','DZEN_TEXT_REQUIRED','DZEN_IMAGE_URL_INVALID','DZEN_REMOTE_IMAGE_BINDING_REQUIRED','DZEN_REMOTE_DELIVERY_NOT_CONFIGURED','DZEN_REMOTE_DELIVERY_SCOPE_MISMATCH','DZEN_REMOTE_DELIVERY_SIZE_EXCEEDED'].includes(closed));
        const failedBeforeSubmit=!received&&(localPreflight||(closed==='DZEN_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT'&&Boolean(diagnostic&&!diagnostic.mutationIntent&&!diagnostic.submitIntent&&!diagnostic.cleanupFailed)));
        const reason=received?'DZEN_FACT_PERSISTENCE_FAILED':closed??'DZEN_PUBLICATION_UNCERTAIN';
        const editorInspection=error instanceof DzenEditorInspectionError?error.inspection:undefined;
        const draftInspection=error instanceof DzenRetainedDraftError?error.inspection:undefined;
        let auditRetained=true;
        try{await ports.freeze(claim,reason,{...telemetry,failedBeforeSubmit});}catch{auditRetained=false;console.warn(JSON.stringify({event:'dzen_outcome_persistence_failed',code:'DZEN_AUDIT_UPDATE_UNAVAILABLE',retryAllowed:false}));}
        return{outcome:failedBeforeSubmit?'failed_before_submit':'uncertain_after_submit',reason,retryAllowed:false,...telemetry,operatorDiagnostic:{code:reason,
            ...(editorInspection?{editorInspection}:{}),
            ...(draftInspection?{draftInspection}:{}),
            ...(error instanceof DzenGuardError?{guardFailures:error.failures}:{}),
            summary:!auditRetained?'Planner could not update the outcome; the durable original started claim still requires reconciliation.':failedBeforeSubmit?'The registered Dzen adapter stopped before provider mutation; no publication is confirmed.':received?'Dzen was read successfully, but the canonical fact was not committed.':'Dzen publication has no verified result for the retained original attempt.',
            actions:draftInspection?['The exact retained draft was inspected without a provider write. Repair the native image upload using this evidence.','Do not create another article, reset the original attempt or call Publish again.']:editorInspection?['The retained attempt has no original native object identity. Use the bounded editor diagnostic to repair the native creation step.','Do not call Publish again or adopt a similar draft. Continuation requires an admitted original-attempt recovery contract.']:['Run ba_reconcile_publication for this same project and task.','If readback is unavailable, inspect the registered Dzen adapter using the retained original attempt. Do not send again or replace the idempotency key.'],
            retryAllowed:false,reconciliationOnly:true}};
    }
}
