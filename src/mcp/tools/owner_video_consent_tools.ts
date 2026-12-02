import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {RemotePrincipal} from '../remote-auth';
import {ownerVideoConsentInput,OWNER_VIDEO_CONSENT_COMMAND} from '../../services/owner_video_consent_contract';
import {approveOwnerVideoWithPrisma} from '../../services/owner_video_consent.service';
import {asToolResult,INTERNAL_MUTATION_ANNOTATIONS} from './common';
/** A human owner's exact-video attestation is distinct from automatic visual review and publication. */
export function registerOwnerVideoConsentTools(server:McpServer,principal?:Readonly<RemotePrincipal>|null,
    approve:typeof approveOwnerVideoWithPrisma=approveOwnerVideoWithPrisma):void{
    server.registerTool(OWNER_VIDEO_CONSENT_COMMAND,{description:'Record explicit current-owner approval of one exact uploaded VK Clip MP4 and accepted caption. Call ONLY after the human owner has reviewed and approved this video and description; never infer approval from upload, feature implementation consent or a previous video. Bind current task/revision/body/asset/version/hash/URL/upload/Art decision/manifest. Does not accept text, change Art decision, release or publish; cannot take over claimed review work. Do not put credentials in the approval reference.',
        annotations:INTERNAL_MUTATION_ANNOTATIONS,inputSchema:ownerVideoConsentInput},async args=>{
        try{return asToolResult(await approve(args,principal));}
        catch(error:unknown){
            const code=error instanceof Error?/^\[((?:OWNER_VIDEO|MEDIA_UPLOAD)_[A-Z_]+)\]$/.exec(error.message)?.[1]:undefined;
            return{...asToolResult({code:code??'OWNER_VIDEO_APPROVAL_UNAVAILABLE',approved:false,released:false,published:false,
                action:'Read the exact video, accepted description and current review state. Obtain explicit owner consent; preserve claimed review and publication history.'}),isError:true};
        }
    });
}
