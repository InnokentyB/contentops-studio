import {z} from 'zod';
import type {RemotePrincipal} from '../mcp/remote-auth';
import {resolveVkRemoteDeliveryConfig,extractNormalizedVkAccountId,type VkRemoteDeliveryConfig} from './vk_remote_delivery.client';
const schema=z.object({protocol:z.literal('planner-delivery-capabilities/1'),provider:z.literal('vk'),projectId:z.number().int().positive(),
    accountId:z.string(),installationId:z.string(),buildSha256:z.string().regex(/^[a-f0-9]{64}$/),evidenceBasis:z.literal('self_reported_code'),
    formats:z.array(z.enum(['feed_image','clip_mp4'])).max(2),maxVideoBytes:z.number().int().positive().max(52428800),chromiumSandbox:z.boolean(),
    traceProtocol:z.literal('publication-trace/1').optional(),verificationProtocol:z.literal('planner-vk-publication-verification/1').optional(),mediaOriginsConfigured:z.boolean(),nativeSession:z.literal('NOT_CHECKED'),nativeClipPermission:z.literal('NOT_CHECKED'),publicationAuthorized:z.literal(false)}).strict();
export type VkCapabilityFailureReason = 'ENDPOINT_UNSUPPORTED' | 'HTTP_STATUS' | 'EMPTY_RESPONSE' | 'RESPONSE_TOO_LARGE' | 'INVALID_JSON' | 'INVALID_REPORT' | 'SCOPE_MISMATCH' | 'TIMEOUT' | 'NETWORK_ERROR';
/** Closed, secret-free diagnostics: never retain the original error, response body or URL. */
export class VkCapabilityFailure extends Error {
    constructor(readonly reason:VkCapabilityFailureReason,readonly httpStatus?:number){
        super('[VK_REMOTE_CAPABILITIES_UNVERIFIED]');this.name='VkCapabilityFailure';
    }
}
/** Read code capabilities from the registered service only; no session/login/rights observation is performed. */
export async function fetchVkRemoteCapabilities(config:VkRemoteDeliveryConfig,fetchImpl:typeof fetch=fetch):Promise<z.infer<typeof schema>>{
    const endpoint=new URL(config.endpoint);endpoint.pathname=endpoint.pathname.replace(/\/deliver\/?$/,'/capabilities');endpoint.search='';endpoint.hash='';
    if(endpoint.pathname===new URL(config.endpoint).pathname)throw new VkCapabilityFailure('ENDPOINT_UNSUPPORTED');
    try{
        const response=await fetchImpl(endpoint,{method:'GET',headers:{authorization:`Bearer ${config.bearerToken}`},redirect:'error',signal:AbortSignal.timeout(5000)});
        if(!response.ok){await response.body?.cancel();throw new VkCapabilityFailure('HTTP_STATUS',response.status);}
        if(!response.body)throw new VkCapabilityFailure('EMPTY_RESPONSE');
        const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
        try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>16384)throw new VkCapabilityFailure('RESPONSE_TOO_LARGE');parts.push(part.value);}}
        finally{try{await reader.cancel();}finally{reader.releaseLock();}}
        let parsed:unknown;
        try{parsed=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new VkCapabilityFailure('INVALID_JSON');}
        const checked=schema.safeParse(parsed);
        if(!checked.success)throw new VkCapabilityFailure('INVALID_REPORT');
        const result=checked.data;
        if(result.projectId!==config.projectId||result.accountId!==config.accountId||result.installationId!==config.installationId)throw new VkCapabilityFailure('SCOPE_MISMATCH');
        return result;
    }catch(error){
        if(error instanceof VkCapabilityFailure)throw error;
        throw new VkCapabilityFailure(error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError')?'TIMEOUT':'NETWORK_ERROR');
    }
}
/** Authenticated tenant-owned channel resolution, with no caller URL or credential input. */
export async function getVkRemoteCapabilities(projectId:number,channelId:number,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
    const[{default:db},{mediaUploadOwner}]=await Promise.all([import('../db'),import('./media_upload_repository')]);
    const config=resolveVkRemoteDeliveryConfig();
    if(!config||config.projectId!==projectId)throw Error('[VK_REMOTE_CAPABILITIES_SCOPE_MISMATCH]');
    await db.$transaction(async tx=>{
        await mediaUploadOwner(tx,projectId,principal);
        const channel=await tx.socialChannel.findFirst({where:{id:channelId,project_id:projectId,type:'vk',is_active:true}});
        const channelConfig=z.record(z.string(),z.unknown()).safeParse(channel?.config);
        if(!channel||!channelConfig.success||extractNormalizedVkAccountId(channelConfig.data)!==config.accountId)throw Error('[VK_REMOTE_CAPABILITIES_SCOPE_MISMATCH]');
    });
    const result=await fetchVkRemoteCapabilities(config);
    return{...result,codeCapabilitiesVerified:true,clipCodeReady:result.formats.includes('clip_mp4')&&result.chromiumSandbox&&result.mediaOriginsConfigured,
        observation:'registered_service_self_report',nativeReadiness:'NOT_CHECKED',publicationReady:false};
}
