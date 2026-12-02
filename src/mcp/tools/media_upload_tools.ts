import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {RemotePrincipal} from '../remote-auth';
import {mediaUploadBegin,mediaUploadPart,mediaUploadScope} from '../../services/media_upload_contract';
import {productionMediaUpload} from '../../services/media_upload_production';
import type {MediaUploadService} from '../../services/media_upload.service';
import {asToolResult,INTERNAL_MUTATION_ANNOTATIONS} from './common';
const descriptions={
    begin:'Begin private resumable MP4 source ingestion for an existing accepted VK Clip and source-request Art decision. Max50MiB; returns1MiB chunk size. Does not approve or publish.',
    part:'Upload one base64 chunk of at most1MiB with its SHA256 and zero-based part index. Identical retries are safe; never send the whole video as one argument.',
    status:'Read upload receipt and received part indexes. No source bytes or credentials returned.',
    complete:'Verify and store the complete MP4, attach one candidate to its exact accepted revision, and request normal visual review. Does not approve, release or send. Safe to repeat.',
    abort:'Abort this owner upload and remove only its staged chunks; completed assets are preserved.'
};
/** Publisher ingestion is separate from editorial approval and outbound publication authority. */
export function registerMediaUploadTools(server:McpServer,principal?:Readonly<RemotePrincipal>|null,
    service:()=>Promise<MediaUploadService>=productionMediaUpload):void{
    for(const action of ['begin','part','status','complete','abort'] as const){
        server.registerTool(`ba_media_upload_${action}`,{description:descriptions[action],
            annotations:action==='status'?{readOnlyHint:true}:INTERNAL_MUTATION_ANNOTATIONS,
            inputSchema:action==='begin'?mediaUploadBegin:action==='part'?mediaUploadPart:mediaUploadScope},async (args:unknown)=>{
            try{return asToolResult(await(await service())[action](args,principal));}
            catch(error:unknown){
                const code=error instanceof Error?/^\[(MEDIA_UPLOAD_[A-Z_]+)\]$/.exec(error.message)?.[1]:undefined;
                return{...asToolResult({code:code??'MEDIA_UPLOAD_UNAVAILABLE',action:'Inspect upload status and exact accepted source request. Ingestion never sends a publication.'}),isError:true};
            }
        });
    }
}
