import {createHash} from 'node:crypto';
import {z} from 'zod';
import {resolveVkRemoteDeliveryConfig} from './vk_remote_delivery.client';
import {deliveryTraceId,boundedRemoteJson} from './publication_trace';
import {nativeVerificationFailure} from './vk_native_verification_diagnostics';
const id=z.number().int().positive().safe(),digest=z.string().regex(/^[a-f0-9]{64}$/);
const bindingSchema=z.object({projectId:id,provider:z.literal('vk'),accountId:z.string().regex(/^-[1-9]\d{0,18}$/),installationId:z.string().min(1).max(160),taskId:id,attemptId:id,jobId:z.null(),workItemId:z.null(),generation:z.literal(1),revision:id,packageDigest:digest,manifest:z.string().max(200),key:z.string().min(1).max(200)}).strict();
const receiptSchema=z.object({attemptId:id,generation:z.number().int().positive(),packageDigest:digest,objectId:z.string().regex(/^clip-[1-9]\d*_[1-9]\d*$/),publicUrl:z.string().url().max(2048),publishedAt:z.iso.datetime()}).strict();
const resultSchema=z.object({protocol:z.literal('planner-vk-publication-verification/1'),binding:bindingSchema,traceId:z.string().regex(/^[a-f0-9]{32}$/),state:z.enum(['VERIFIED','NEEDS_OWNER_ATTESTATION','IDENTITY_UNCONFIRMED']),retryAllowed:z.literal(false),nativeReadOnly:z.literal(true),collectionComplete:z.literal(false),receipt:receiptSchema.optional(),timestampBasis:z.literal('confirmation_time').optional(),observed:z.object({objectId:z.string().max(200),publicUrl:z.string().max(2048)}).strict().optional()}).strict();
export interface VkVerificationRequest {projectId:number;taskId:number;accountId:string;revision:number;text:string;videoUrl:string;idempotencyKey:string;traceId:string;claimedPublicUrl?:string}
export interface VkObservedClip {objectId:string;publicUrl:string}
/** Reconstruct the original legacy payload identity without creating a new claim/key or sending media. */
export async function verifyVkRemotePublication(input:VkVerificationRequest,options:{env?:Record<string,string|undefined>;fetchImpl?:typeof fetch}={}):Promise<{state:'VERIFIED'|'NEEDS_OWNER_ATTESTATION'|'IDENTITY_UNCONFIRMED';retryAllowed:false;binding:z.infer<typeof bindingSchema>;receipt?:z.infer<typeof receiptSchema>;timestampBasis?:'confirmation_time';observed?:VkObservedClip}> {
    const config=resolveVkRemoteDeliveryConfig(options.env);
    if(!config||config.projectId!==input.projectId||config.accountId!==input.accountId)throw Error('[VK_REMOTE_DELIVERY_SCOPE_MISMATCH]');
    const payload:Record<string,string>={placement:'clip',videoUrl:input.videoUrl};if(input.text.trim())payload.text=input.text.trim();
    const ordered=Object.fromEntries(Object.keys(payload).sort().map(key=>[key,payload[key]]));
    const binding=bindingSchema.parse({projectId:config.projectId,provider:'vk',accountId:config.accountId,installationId:config.installationId,taskId:input.taskId,attemptId:input.taskId,jobId:null,workItemId:null,generation:1,revision:input.revision,packageDigest:createHash('sha256').update(JSON.stringify(ordered)).digest('hex'),manifest:`vk-planner-task-${input.taskId}`,key:input.idempotencyKey});
    if(deliveryTraceId(binding)!==input.traceId)throw Error('[VK_ORIGINAL_BINDING_MISMATCH]');
    const endpoint=new URL(config.endpoint);if(!/\/deliver\/?$/.test(endpoint.pathname))throw Error('[VK_REMOTE_DELIVERY_NOT_CONFIGURED]');
    endpoint.pathname=endpoint.pathname.replace(/\/deliver\/?$/,'/verify-publication');
    const response=await(options.fetchImpl??fetch)(endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${config.bearerToken}`},body:JSON.stringify({binding,traceId:input.traceId,...(input.claimedPublicUrl?{claimedPublicUrl:input.claimedPublicUrl}:{})}),redirect:'error',signal:AbortSignal.timeout(55000)});
    if(!response.ok)throw await nativeVerificationFailure(response);
    const result=resultSchema.parse(await boundedRemoteJson(response));
    if(JSON.stringify(result.binding)!==JSON.stringify(binding)||result.traceId!==input.traceId)throw Error('[VK_ORIGINAL_BINDING_MISMATCH]');
    const observed=result.observed;
    if(observed&&(!new RegExp(`^clip${binding.accountId}_[1-9]\\d*$`).test(observed.objectId)||observed.publicUrl!==`https://vk.com/${observed.objectId}`))throw Error('[VK_VERIFICATION_PROOF_INVALID]');
    if(result.state!=='VERIFIED'){
        if(result.receipt||result.timestampBasis)throw Error('[VK_VERIFICATION_PROOF_INVALID]');
        return{state:result.state,retryAllowed:false as const,binding,...(observed?{observed}:{})};
    }
    const r=result.receipt;
    if(!r||result.timestampBasis!=='confirmation_time'||r.attemptId!==binding.attemptId||r.generation!==binding.generation||r.packageDigest!==binding.packageDigest||!r.objectId.startsWith(`clip${binding.accountId}_`)||r.publicUrl!==`https://vk.com/${r.objectId}`||Math.abs(Date.now()-Date.parse(r.publishedAt))>60000||result.observed?.objectId!==r.objectId||result.observed.publicUrl!==r.publicUrl)throw Error('[VK_VERIFICATION_PROOF_INVALID]');
    return{state:result.state,retryAllowed:false as const,binding,receipt:r,timestampBasis:result.timestampBasis};
}
