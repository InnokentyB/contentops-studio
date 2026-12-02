import {z} from 'zod';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {RemotePrincipal} from '../remote-auth';
import {getVkRemoteCapabilities} from '../../services/vk_remote_capabilities';
import {asToolResult} from './common';
/** Registered-adapter code metadata only, never provider session or native readiness. */
export function registerVkRemoteCapabilitiesTools(server:McpServer,principal?:Readonly<RemotePrincipal>|null):void{
    server.registerTool('ba_get_vk_remote_capabilities',{description:'Read authenticated self-reported code capabilities/build digest from the existing registered remote VK service. No browser/session access, upload or send. Does not verify VK login, rights, native Clip readiness or grant publication authorization.',
        annotations:{readOnlyHint:true,openWorldHint:true},inputSchema:z.object({projectId:z.number().int().positive(),channelId:z.number().int().positive()}).strict()},async args=>{
        try{return asToolResult(await getVkRemoteCapabilities(args.projectId,args.channelId,principal));}
        catch{return{...asToolResult({code:'VK_REMOTE_CAPABILITIES_UNVERIFIED',nativeReadiness:'NOT_CHECKED',publicationReady:false,
            action:'Check the registered service release and capability endpoint. Do not send as a diagnostic or use an alternate route.'}),isError:true};}
    });
}
