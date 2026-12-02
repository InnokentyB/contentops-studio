import {z} from 'zod';
import {createHash} from 'node:crypto';
const id=z.number().int().positive().safe(),digest=z.string().regex(/^[a-f0-9]{64}$/);
export const VK_REMOTE_RELEASE_PLATFORM='vk';
export const VK_REMOTE_RELEASE_ART_ACTION='GENERATE';
export const VK_REMOTE_RELEASE_COMMAND='ba_release_approved_vk_remote_task';
export const vkRemoteReleaseInput=z.object({projectId:id,taskId:id,expectedChannelId:id,expectedAcceptedRevision:id,
    expectedBodySha256:digest,expectedSelectedAssetId:id,expectedAssetSha256:digest,expectedDecisionId:id,expectedDecisionVersion:id,
    expectedScheduleAt:z.iso.datetime(),expectedPublishAt:z.iso.datetime(),expectedManifestChecksum:z.string().regex(/^sha256:[a-f0-9]{64}$/),
    approvalReference:z.string().trim().min(10).max(1000),idempotencyKey:z.string().trim().min(1).max(200)}).strict();
export type VkRemoteReleaseInput=z.infer<typeof vkRemoteReleaseInput>;
export const remoteReleaseProof=z.object({protocol:z.literal('vk-remote-owner-release/1'),project_id:id,task_id:id,channel_id:id,
    content_revision:id,accepted_revision:id,body_sha256:digest,selected_asset_id:id,asset_sha256:digest,
    decision_id:id,decision_version:id,schedule_at:z.iso.datetime(),publish_at:z.iso.datetime(),manifest_checksum:z.string(),
    account_id:z.string(),installation_id:z.string(),endpoint_sha256:digest,asset_url_sha256:digest,
    placement:z.enum(['feed','clip']),publication_mode:z.literal('owner_released'),published:z.literal(false),explicit_send_required:z.literal(true)}).strict();
export type VkRemoteReleaseProof=z.infer<typeof remoteReleaseProof>;
export function remoteReleaseHash(value:string):string{return createHash('sha256').update(value).digest('hex');}
export function checkedRemoteReleaseTask(raw:unknown):{
    task:z.infer<typeof taskSchema>; assetSha256:string; accountId:string;
}{
    const parsed=taskSchema.safeParse(raw);
    if(!parsed.success)throw Error('[VK_REMOTE_RELEASE_TASK_MISMATCH]');
    const task=parsed.data,storage=z.object({planner_storage:z.object({sha256:digest,mime_type:z.enum(['image/jpeg','image/png','video/mp4']),byte_size:z.number().int().positive().optional()})}).safeParse(task.selected_asset.provenance);
    const config=z.object({vk_id:z.union([z.string(),z.number()]).optional(),raw_account:z.object({vk_id:z.union([z.string(),z.number()]).optional()}).optional()}).safeParse(task.channel.config);
    const accountId=config.success?String(config.data.raw_account?.vk_id??config.data.vk_id??''):'';
    if(!task.draft_text.trim()||!storage.success||!/^-[1-9]\d{0,18}$/.test(accountId)||task.accepted_revision!==task.content_revision
        ||task.selected_asset_id!==task.selected_asset.id||task.selected_asset.content_revision!==task.accepted_revision
        ||task.selected_asset.content_item_id!==task.id||task.selected_asset.project_id!==task.project_id
        ||task.channel.id!==task.channel_id||task.channel.project_id!==task.project_id)throw Error('[VK_REMOTE_RELEASE_TASK_MISMATCH]');
    if(task.selected_asset.placement!==task.visual_placement)throw Error('[VK_REMOTE_RELEASE_TASK_MISMATCH]');
    const metadata=storage.data.planner_storage;
    if(task.visual_placement==='clip'?(metadata.mime_type!=='video/mp4'||!metadata.byte_size||metadata.byte_size>50*1024*1024||task.draft_text.length>4000):metadata.mime_type==='video/mp4')throw Error('[VK_REMOTE_RELEASE_TASK_MISMATCH]');
    let url:URL;try{url=new URL(task.selected_asset.file_url);}catch{throw Error('[VK_REMOTE_RELEASE_ASSET_URL_INVALID]');}
    if(url.protocol!=='https:'||url.username||url.password||['localhost','127.0.0.1','0.0.0.0','[::1]'].includes(url.hostname))throw Error('[VK_REMOTE_RELEASE_ASSET_URL_INVALID]');
    return{task,assetSha256:storage.data.planner_storage.sha256,accountId};
}
const taskSchema=z.object({id,project_id:id,channel_id:id,content_revision:id,accepted_revision:id,text_state:z.literal('accepted'),
    draft_text:z.string().min(1).max(16000),status:z.literal('ready_for_execution'),handoff_state:z.literal('ready'),
    publication_mode:z.enum(['approval_required','owner_released']),visual_state:z.literal('APPROVED'),visual_placement:z.enum(['feed','clip']),
    visual_decision_version:id,selected_asset_id:id,schedule_at:z.date(),publish_at:z.date(),published_link:z.null(),publication_fact:z.null(),
    channel:z.object({id,project_id:id,type:z.literal('vk'),is_active:z.literal(true),config:z.unknown()}),
    selected_asset:z.object({id,project_id:id,content_item_id:id,decision_id:id,content_revision:id,status:z.literal('approved'),
        placement:z.enum(['feed','clip']),file_url:z.string(),provenance:z.unknown()})});
