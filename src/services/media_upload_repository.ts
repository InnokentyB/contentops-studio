import {getVisualReassessment} from './visual_reassessment_binding';
import type {Prisma} from '@prisma/client';
import type {RemotePrincipal} from '../mcp/remote-auth';
import {MEDIA_SOURCE_DECISIONS,MEDIA_CLIP_PLACEMENT,MEDIA_CHANNEL_TYPE,mediaDigest,mediaUploadRow,mediaUploadSnapshot,type MediaUploadRow} from './media_upload_contract';
import {lockOwnedPublicationTask} from './publication_owned_guard';
import {assertOwnedPublicationMutable,hasLegacyPublicationUncertainty} from './publication_owned_guard';

/** Derive current owner from authentication; lock the membership to serialize quotas/revocation. */
export async function mediaUploadOwner(tx:Prisma.TransactionClient,projectId:number,principal:Readonly<RemotePrincipal>|null|undefined):Promise<number>{
    if(!principal||!Number.isSafeInteger(principal.userId)||principal.userId<=0||!['owner','publisher'].includes(principal.profile??'')||principal.actorId!==`user:${principal.userId}`
        ||(principal.projectId!==undefined&&principal.projectId!==projectId))throw Error('[MEDIA_UPLOAD_OWNER_REQUIRED]');
    await tx.$queryRaw`SELECT m.id FROM planner.project_members m JOIN planner.users u ON u.id=m.user_id WHERE m.project_id=${projectId} AND m.user_id=${principal.userId} FOR UPDATE OF m FOR SHARE OF u`;
    const member=await tx.projectMember.findUnique({where:{project_id_user_id:{project_id:projectId,user_id:principal.userId}},select:{role:true,user:{select:{is_demo:true}}}});
    if(member?.role!=='owner'||member.user.is_demo)throw Error('[MEDIA_UPLOAD_OWNER_REQUIRED]');
    return principal.userId;
}
/** Expire only this owner's abandoned staging, preserving receipts and completed assets. */
export async function expireMediaUploads(tx:Prisma.TransactionClient,projectId:number,userId:number):Promise<void>{
    await tx.$executeRaw`UPDATE planner.media_uploads SET state='expired' WHERE project_id=${projectId} AND user_id=${userId} AND state IN ('open','completing') AND expires_at<=now()`;
    await tx.$executeRaw`DELETE FROM planner.media_upload_chunks c USING planner.media_uploads u WHERE c.upload_id=u.id AND u.project_id=${projectId} AND u.user_id=${userId} AND u.state IN ('expired','aborted')`;
}
/** Read a scoped upload with an exclusive row lock; foreign UUIDs are indistinguishable from missing. */
export async function getMediaUpload(tx:Prisma.TransactionClient,projectId:number,userId:number,uploadId:string):Promise<MediaUploadRow>{
    const rows=await tx.$queryRaw<unknown[]>`SELECT * FROM planner.media_uploads WHERE id=${uploadId} AND project_id=${projectId} AND user_id=${userId} FOR UPDATE`;
    if(!rows[0])throw Error('[MEDIA_UPLOAD_NOT_FOUND]');
    return mediaUploadRow.parse(rows[0]);
}
/** Snapshot existing accepted source request; uploading never accepts content or chooses a placement. */
export async function currentMediaSnapshot(tx:Prisma.TransactionClient,projectId:number,taskId:number):Promise<ReturnType<typeof mediaUploadSnapshot.parse>>{
    await lockOwnedPublicationTask(tx,{projectId,taskId});
    await assertOwnedPublicationMutable(tx,{projectId,taskId});
    const task=await tx.contentItem.findFirst({where:{id:taskId,project_id:projectId},include:{channel:true,publication_fact:true,
        art_direction_decisions:{where:{status:'active'},orderBy:{decision_version:'desc'},take:1}}});
    const decision=task?.art_direction_decisions[0];
    if(!task||!decision||!task.channel?.is_active||task.channel.type!=='vk'||task.channel.project_id!==projectId
        ||!task.draft_text?.trim()||task.draft_text.length>4000||task.visual_decision_version!==decision.decision_version
        ||task.text_state!=='accepted'||task.accepted_revision!==task.content_revision||task.visual_placement!=='clip'
        ||['publishing','published','failed'].includes(task.status)||hasLegacyPublicationUncertainty(task)
        ||task.publication_mode!=='approval_required'||task.published_link||task.publication_fact
        ||decision.source_content_revision!==task.accepted_revision||decision.placement!==MEDIA_CLIP_PLACEMENT||decision.channel!==MEDIA_CHANNEL_TYPE
        ||!MEDIA_SOURCE_DECISIONS.some(value=>value===decision.decision))throw Error('[MEDIA_UPLOAD_SOURCE_REQUEST_REQUIRED]');
    if(await tx.deliveryAttempt.findFirst({where:{project_id:projectId,content_item_id:taskId}})
        ||await tx.workItem.findFirst({where:{project_id:projectId,content_item_id:taskId,kind:{in:['browser_publish','provider_publish']},state:{notIn:['completed','cancelled']}}}))throw Error('[MEDIA_UPLOAD_HISTORY_CONFLICT]');
    const reassessment=await getVisualReassessment(tx,projectId,taskId);
    return mediaUploadSnapshot.parse({reassessmentGeneration:reassessment?.generation??null,taskId:task.id,channelId:task.channel_id,revision:task.accepted_revision,bodySha256:mediaDigest(task.draft_text??''),
        decisionId:decision.id,decisionVersion:decision.decision_version,placement:decision.placement,decision:decision.decision});
}
/** Keep status safe for MCP: no chunks, storage secrets or object payloads. */
export async function mediaUploadStatus(tx:Prisma.TransactionClient,row:MediaUploadRow):Promise<Record<string,unknown>>{
    const chunks=await tx.$queryRaw<{part:number}[]>`SELECT part FROM planner.media_upload_chunks WHERE upload_id=${row.id} ORDER BY part`;
    return{upload_id:row.id,state:row.state,task_id:row.task_id,asset_id:row.asset_id,byte_size:row.byte_size,sha256:row.sha256,
        chunk_bytes:1048576,received_parts:chunks.map(part=>part.part),expires_at:row.expires_at.toISOString()};
}
