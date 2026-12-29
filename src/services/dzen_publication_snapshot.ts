import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import prisma from '../db';
import {computePublicationPackageHash,extractAssetSha256,UNIFIED_APPROVE_COMMAND} from './unified_publication_contract';
import {isDzenPublicationPlatform} from './vk_publication_route_contract';
import {extractNormalizedDzenAccountId,resolveDzenRemoteDeliveryConfig} from './dzen_remote_delivery.client';
import {DzenGuardError,type DzenGuardFailure} from './dzen_verification_contract';
export type DzenDb=Prisma.TransactionClient|typeof prisma;
export interface DzenTaskScope {projectId:number;taskId:number;actorId:string}
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const dzenClaimSchema=z.object({projectId:z.number().int().positive(),taskId:z.number().int().positive(),actorId:z.string().regex(/^user:[1-9]\d*$/),
    attemptId:z.number().int().positive(),jobId:z.string().uuid(),revision:z.number().int().positive(),channelId:z.number().int().positive(),
    assetId:z.number().int().positive().nullable(),mediaSha256:digest.nullable(),packageHash:digest,approvalId:z.number().int().positive(),
    accountId:z.string().min(1).max(200),installationId:z.string().min(1).max(160),idempotencyKey:z.string().min(1).max(200)}).strict();
export type DzenSendClaim=z.infer<typeof dzenClaimSchema>;
const approvalSchema=z.object({protocol:z.literal('unified-publication-approval/1'),package_hash:digest});
/** Current tenant-owned records and actual Owner membership are resolved again at every mutation boundary. */
export async function dzenSnapshot(db:DzenDb,scope:DzenTaskScope,approvalId?:number){
    const user=/^user:([1-9]\d*)$/.exec(scope.actorId);if(!user)throw Error('[OWNER_REQUIRED]');
    const member=await db.projectMember.findUnique({where:{project_id_user_id:{project_id:scope.projectId,user_id:Number(user[1])}},select:{role:true,user:{select:{is_demo:true}}}});
    if(!member||member.role!=='owner'||member.user.is_demo)throw Error('[OWNER_REQUIRED]');
    const task=await db.contentItem.findFirst({where:{id:scope.taskId,project_id:scope.projectId},include:{channel:true,selected_asset:true,publication_fact:true}});
    if(!task)throw new DzenGuardError([{code:'DZEN_TASK_NOT_FOUND',summary:'No tenant-owned publication task was found.'}]);
    const channel=task.channel,failures:DzenGuardFailure[]=[];
    const fail=(code:string,summary:string):void=>{failures.push({code,summary});};
    if(!channel)fail('DZEN_CHANNEL_REQUIRED','The task has no publication channel.');
    else{
        if(channel.project_id!==scope.projectId)fail('DZEN_CHANNEL_SCOPE_MISMATCH','The channel does not belong to this project.');
        if(!channel.is_active)fail('DZEN_CHANNEL_INACTIVE','The publication channel is inactive.');
        if(!isDzenPublicationPlatform(channel.type))fail('DZEN_CHANNEL_TYPE_MISMATCH','The selected channel is not Dzen.');
    }
    if(task.text_state!=='accepted')fail('DZEN_TEXT_NOT_ACCEPTED','The current text is not accepted.');
    if(!task.accepted_revision)fail('DZEN_ACCEPTED_REVISION_REQUIRED','No accepted revision is recorded.');
    else if(task.accepted_revision!==task.content_revision)fail('DZEN_REVISION_CHANGED','The current revision differs from the accepted revision.');
    if(!task.draft_text?.trim())fail('DZEN_TEXT_REQUIRED','The accepted publication body is empty.');
    if(task.publication_mode!=='owner_released')fail('DZEN_RELEASE_REQUIRED','This exact package has not been released by its Owner.');
    if(!['ready_for_execution','publishing','published'].includes(task.status))fail('DZEN_TASK_STATE_HELD','The current task state does not admit this operation.');
    const asset=task.selected_asset;
    if(task.visual_state!=='APPROVED'&&task.visual_state!=='NOT_REQUIRED')fail('DZEN_VISUAL_NOT_APPROVED','Visual review is not complete.');
    const mediaSha256=asset?extractAssetSha256(asset.provenance):null;
    if(asset){
        if(asset.project_id!==scope.projectId||asset.content_item_id!==scope.taskId)fail('DZEN_ASSET_SCOPE_MISMATCH','The image does not belong to this publication.');
        if(asset.status!=='approved')fail('DZEN_ASSET_NOT_APPROVED','The selected image is not approved.');
        if(task.accepted_revision&&asset.content_revision!==task.accepted_revision)fail('DZEN_ASSET_REVISION_CHANGED','The image belongs to a different content revision.');
        if(!mediaSha256)fail('DZEN_ASSET_HASH_REQUIRED','The approved image has no managed SHA-256 identity.');
        if(!asset.file_url)fail('DZEN_ASSET_SOURCE_REQUIRED','The approved image has no usable source.');
    }
    if(failures.length||!channel||!task.accepted_revision||!task.draft_text)throw new DzenGuardError(failures);
    const parsedConfig=z.record(z.string(),z.unknown()).safeParse(channel.config);
    if(!parsedConfig.success)throw new DzenGuardError([{code:'DZEN_CHANNEL_CONFIGURATION_INVALID',summary:'The Dzen channel configuration is malformed.'}]);
    const accountId=extractNormalizedDzenAccountId(parsedConfig.data);const remote=resolveDzenRemoteDeliveryConfig();
    if(!remote||remote.projectId!==scope.projectId||remote.accountId!==accountId)throw Error('[DZEN_REMOTE_SCOPE_UNAVAILABLE]');
    const packageHash=computePublicationPackageHash({projectId:scope.projectId,taskId:scope.taskId,channelId:channel.id,placement:task.visual_placement??'feed',text:task.draft_text,mediaSha256});
    const approval=await db.workflowEvent.findFirst({where:{project_id:scope.projectId,content_item_id:scope.taskId,command:UNIFIED_APPROVE_COMMAND,...(approvalId?{id:approvalId}:{})},orderBy:{id:'desc'}});
    const parsed=approvalSchema.safeParse(approval?.after_state);
    if(!approval||!parsed.success||parsed.data.package_hash!==packageHash||approval.actor_id!==scope.actorId)throw Error('[DZEN_APPROVAL_CHANGED]');
    const legacy=await db.workflowEvent.findFirst({where:{project_id:scope.projectId,content_item_id:scope.taskId,command:{startsWith:'owned_publication.'}},select:{id:true}});
    if(legacy||await db.connectorDispatchJob.findFirst({where:{project_id:scope.projectId,content_item_id:scope.taskId},select:{id:true}})
        ||await db.workItem.findFirst({where:{project_id:scope.projectId,content_item_id:scope.taskId,kind:'browser_publish',state:{in:['claimed','queued','in_progress']}},select:{id:true}}))throw Error('[DZEN_OTHER_LIFECYCLE_HELD]');
    return{task,channel,channelConfig:parsedConfig.data,asset,mediaSha256,accountId:remote.accountId,installationId:remote.installationId,packageHash,approval,revision:task.accepted_revision};
}
export function requireDzenClaimCurrent(claim:DzenSendClaim,snapshot:Awaited<ReturnType<typeof dzenSnapshot>>):void {
    if(claim.revision!==snapshot.revision||claim.channelId!==snapshot.task.channel_id||claim.assetId!==(snapshot.asset?.id??null)
        ||claim.mediaSha256!==snapshot.mediaSha256||claim.packageHash!==snapshot.packageHash||claim.approvalId!==snapshot.approval.id
        ||claim.accountId!==snapshot.accountId||claim.installationId!==snapshot.installationId)throw Error('[DZEN_ACCEPTED_PACKAGE_CHANGED]');
}
