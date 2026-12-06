import {z} from 'zod';
import {boundedRemoteJson} from './publication_trace';
const nativeCode=z.enum([
    'RPD_VK_CLIP_ATTACHMENT_UNCONFIRMED','RPD_VK_CLIP_LISTING_UNCONFIRMED',
    'RPD_VK_CLIP_REDIRECT_UNCONFIRMED','RPD_VK_CLIP_VIDEO_NOT_VISIBLE',
    'RPD_VK_CLIP_METADATA_UNCONFIRMED','RPD_VK_NATIVE_NAVIGATION_UNCONFIRMED',
    'RPD_VK_NATIVE_DOM_UNCONFIRMED','RPD_BROWSER_BUSY','RPD_LOGIN_REQUIRED',
    'RPD_CHALLENGE_REQUIRED','RPD_DEADLINE','RPD_SCOPE','RPD_BINDING_CONFLICT',
    'RPD_RECOVERY','RPD_CLEANUP_FAILED','RPD_VERIFICATION_UNAVAILABLE',
    'RPD_UNAUTHORIZED','RPD_INVALID','VK_NATIVE_VERIFICATION_UNAVAILABLE',
]);
type Code=z.infer<typeof nativeCode>;
const readinessSchema=z.object({headPresent:z.boolean(),canonicalMatches:z.boolean(),embedPresent:z.boolean(),embedMatches:z.boolean(),videoPresent:z.boolean(),playerMatches:z.boolean(),playable:z.boolean(),unavailable:z.boolean()}).strict();
type Readiness=z.infer<typeof readinessSchema>;
/** Carries only a closed code; provider bodies and browser exceptions are never retained. */
export class VkNativeVerificationError extends Error {
    constructor(readonly code:Code,readonly readiness?:Readiness){super(`[${code}]`);this.name='VkNativeVerificationError';}
}
/** Consume bounded failure JSON and discard unreviewed fields, including any secrets. */
export async function nativeVerificationFailure(response:Response):Promise<VkNativeVerificationError> {
    try{
        const raw=await boundedRemoteJson(response);
        const parsed=z.object({code:nativeCode}).safeParse(raw);
        const readiness=z.object({nativeReadiness:readinessSchema}).safeParse(raw);
        return new VkNativeVerificationError(parsed.success?parsed.data.code:'VK_NATIVE_VERIFICATION_UNAVAILABLE',readiness.success?readiness.data.nativeReadiness:undefined);
    }catch{
        // Malformed/oversized bodies cannot provide authority or leak their contents.
        return new VkNativeVerificationError('VK_NATIVE_VERIFICATION_UNAVAILABLE');
    }
}
/** Operator-facing readonly remediation; never grants permission to repeat a publication. */
export function nativeVerificationDiagnostic(error:unknown):Record<string,unknown>|null {
    if(!(error instanceof VkNativeVerificationError))return null;
    const code=error.code;
    const action=code==='RPD_LOGIN_REQUIRED'||code==='RPD_CHALLENGE_REQUIRED'
        ?'Restore the existing registered executor session through its approved managed route, then repeat only reconciliation.'
        :code==='RPD_BINDING_CONFLICT'||code==='RPD_SCOPE'||code==='RPD_RECOVERY'
        ?'Inspect the retained original attempt and exact registered binding; do not reset custody or change the publication key.'
        :'Inspect this bounded native observation stage in the registered executor. Repair readonly page readiness or selectors, then repeat reconciliation only.';
    return{error:code,code,stage:'native_observation',...(error.readiness?{native_readiness:error.readiness}:{}),
        cause:'The registered VK executor could not confirm the requested existing Clip during its bounded native read.',
        action,retryAllowed:false,retry_allowed:false,submission_permitted:false};
}
