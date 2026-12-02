import {vkRemoteReleaseDiagnostic} from './vk_remote_release_diagnostic';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {RemotePrincipal} from '../remote-auth';
import {vkRemoteReleaseInput,VK_REMOTE_RELEASE_COMMAND} from '../../services/vk_remote_release_contract';
import {releaseVkRemoteTaskWithPrisma} from '../../services/vk_remote_owner_release.service';
import {INTERNAL_MUTATION_ANNOTATIONS,asToolResult} from './common';
/** Audited local release only: no provider call, queue, token or transport change. */
export function registerVkRemoteReleaseTools(server:McpServer,principal?:Readonly<RemotePrincipal>|null,
    release:typeof releaseVkRemoteTaskWithPrisma=releaseVkRemoteTaskWithPrisma):void{
    server.registerTool(VK_REMOTE_RELEASE_COMMAND,{
        description:'Authorize one exact accepted VK feed image or MP4 Clip package for the existing registered remote adapter. Records an audited owner release only; never sends, enqueues browser work, verifies VK login, or changes provider restrictions. Requires authenticated current non-demo project owner and exact revision/asset/decision/schedule/manifest bindings.',
        annotations:INTERNAL_MUTATION_ANNOTATIONS,inputSchema:vkRemoteReleaseInput
    },async args=>{try{return asToolResult(await release(args,principal));}catch(error:unknown){return vkRemoteReleaseDiagnostic(error);}});
}
