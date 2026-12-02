import {z} from 'zod';
import type {RemotePrincipal} from '../mcp/remote-auth';
import {resolveVkRemoteDeliveryConfig,extractNormalizedVkAccountId,type VkRemoteDeliveryConfig} from './vk_remote_delivery.client';
const schema=z.object({protocol:z.literal('planner-delivery-capabilities/1'),provider:z.literal('vk'),projectId:z.number().int().positive(),
    accountId:z.string(),installationId:z.string(),buildSha256:z.string().regex(/^[a-f0-9]{64}$/),evidenceBasis:z.literal('self_reported_code'),
    formats:z.array(z.enum(['feed_image','clip_mp4'])).max(2),maxVideoBytes:z.number().int().positive().max(52428800),chromiumSandbox:z.boolean(),
    mediaOriginsConfigured:z.boolean(),nativeSession:z.literal('NOT_CHECKED'),nativeClipPermission:z.literal('NOT_CHECKED'),publicationAuthorized:z.literal(false)}).strict();
/** Read code capabilities from the registered service only; no session/login/rights observation is performed. */
export async function fetchVkRemoteCapabilities(config:VkRemoteDeliveryConfig,fetchImpl:typeof fetch=fetch):Promise<z.infer<typeof schema>>{
    const endpoint=new URL(config.endpoint);endpoint.pathname=endpoint.pathname.replace(/\/deliver\/?$/,'/capabilities');endpoint.search='';endpoint.hash='';
    if(endpoint.pathname===new URL(config.endpoint).pathname)throw Error('[VK_REMOTE_CAPABILITIES_ENDPOINT_UNSUPPORTED]');
    try{
        const response=await fetchImpl(endpoint,{method:'GET',headers:{authorization:`Bearer ${config.bearerToken}`},redirect:'error',signal:AbortSignal.timeout(5000)});
        if(!response.body)throw Error('CAPABILITIES_UNAVAILABLE');
        const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
        try{if(!response.ok)throw Error('CAPABILITIES_UNAVAILABLE');while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>16384)throw Error('CAPABILITIES_SIZE');parts.push(part.value);}}
        finally{try{await reader.cancel();}finally{reader.releaseLock();}}
        const result=schema.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
        if(result.projectId!==config.projectId||result.accountId!==config.accountId||result.installationId!==config.installationId)throw Error('CAPABILITIES_SCOPE');
        return result;
    }catch{throw Error('[VK_REMOTE_CAPABILITIES_UNVERIFIED]');}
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
