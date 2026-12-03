import {RemotePublicationError,safePublicationTraceDetails} from './publication_trace';
import type {UnifiedDispatchOutcome} from './unified_publication.service';

/** Preserve safe remote evidence without granting retry or changing original custody. */
export function publicationRemoteFailureOutcome(error:unknown):UnifiedDispatchOutcome {
    const telemetry=error instanceof RemotePublicationError?{traceId:error.traceId,...(error.diagnostic?{diagnostic:error.diagnostic}:{}),...safePublicationTraceDetails(error)}:{};
    const message=error instanceof Error?error.message:'';
    if(error instanceof RemotePublicationError&&message.startsWith('[VK_REMOTE_DELIVERY_BLOCKED]'))
        return{outcome:'blocked',reason:'VK_REMOTE_DELIVERY_BLOCKED',retryAllowed:false,...telemetry};
    const before=/^\[VK_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:([A-Z0-9_]+)\]/.exec(message);
    if(before)return{outcome:'failed_before_submit',reason:before[1],retryAllowed:true,...telemetry};
    return{outcome:'uncertain_after_submit',reason:'VK_PUBLICATION_UNCERTAIN',retryAllowed:false,...telemetry};
}
