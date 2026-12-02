import {z} from 'zod';
import {createHash} from 'node:crypto';
export const MEDIA_SOURCE_DECISIONS=['SOURCE_REQUIRED','MANUAL_ASSET_REQUIRED'] as const;
export const MEDIA_CLIP_PLACEMENT='clip';
export const MEDIA_CHANNEL_TYPE='vk';
export const MEDIA_CHUNK_BYTES=1024*1024;
export const MEDIA_MAX_BYTES=50*MEDIA_CHUNK_BYTES;
const id=z.number().int().positive().safe();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const mediaUploadBegin=z.object({projectId:id,taskId:id,expectedAcceptedRevision:id,expectedDecisionId:id,
    sha256:digest,byteSize:z.number().int().positive().max(MEDIA_MAX_BYTES),fileName:z.string().min(1).max(200).regex(/^[^/\\\x00-\x1f]+$/),
    idempotencyKey:z.string().min(1).max(200)}).strict();
export const mediaUploadScope=z.object({projectId:id,uploadId:z.string().uuid()}).strict();
export const mediaUploadPart=mediaUploadScope.extend({part:z.number().int().min(0).max(49),
    sha256:digest,dataBase64:z.string().min(4).max(4*Math.ceil(MEDIA_CHUNK_BYTES/3))}).strict();
export const mediaUploadSnapshot=z.object({taskId:id,channelId:id,revision:id,bodySha256:digest,decisionId:id,decisionVersion:id,
    reassessmentGeneration:z.string().uuid().nullable(),placement:z.literal(MEDIA_CLIP_PLACEMENT),decision:z.enum(MEDIA_SOURCE_DECISIONS)}).strict();
export const mediaUploadRow=z.object({id:z.string().uuid(),project_id:id,user_id:id,task_id:id,request_hash:digest,
    snapshot:mediaUploadSnapshot,file_name:z.string(),sha256:digest,byte_size:id,state:z.enum(['open','completing','completed','aborted','expired']),lease_id:z.string().uuid().nullable(),lease_until:z.date().nullable(),
    asset_id:id.nullable(),expires_at:z.date()});
export type MediaUploadRow=z.infer<typeof mediaUploadRow>;
/** Hash source bytes without recording them in audit/logs. */
export function mediaDigest(bytes:string|Buffer):string{return createHash('sha256').update(bytes).digest('hex');}
/** Decode one canonical, bounded chunk. Whitespace/data URI inputs are deliberately rejected. */
export function mediaChunk(value:string,sha256:string):Buffer{
    if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('[MEDIA_UPLOAD_CHUNK_INVALID]');
    const bytes=Buffer.from(value,'base64');
    if(!bytes.length||bytes.length>MEDIA_CHUNK_BYTES||bytes.toString('base64')!==value||mediaDigest(bytes)!==sha256)throw Error('[MEDIA_UPLOAD_CHUNK_INVALID]');
    return bytes;
}
