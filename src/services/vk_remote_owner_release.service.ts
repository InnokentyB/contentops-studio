import type {Prisma} from '@prisma/client';
import type {RemotePrincipal} from '../mcp/remote-auth';
import type {VkRemoteDeliveryConfig} from './vk_remote_delivery.client';
import {VK_REMOTE_RELEASE_PLATFORM,VK_REMOTE_RELEASE_ART_ACTION,VK_REMOTE_RELEASE_COMMAND,vkRemoteReleaseInput,remoteReleaseProof,checkedRemoteReleaseTask,remoteReleaseHash,
    type VkRemoteReleaseInput,type VkRemoteReleaseProof} from './vk_remote_release_contract';
export interface VkRemoteReleaseDependencies {
    transaction<T>(work:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>;
    manifest(projectId:number,userId:number,tx:Prisma.TransactionClient):Promise<string>;
    config():VkRemoteDeliveryConfig|null;
}
async function requireOwner(tx:Prisma.TransactionClient,projectId:number,userId:number):Promise<void>{
    await tx.$queryRaw`SELECT m.id FROM planner.project_members m JOIN planner.users u ON u.id=m.user_id WHERE m.project_id=${projectId} AND m.user_id=${userId} FOR SHARE OF m,u`;
    const member=await tx.projectMember.findUnique({where:{project_id_user_id:{project_id:projectId,user_id:userId}},select:{role:true,user:{select:{is_demo:true}}}});
    if(member?.role!=='owner'||member.user.is_demo)throw Error('[OWNER_REQUIRED]');
}
async function locks(tx:Prisma.TransactionClient,projectId:number,taskId:number):Promise<void>{
    await tx.$queryRaw`SELECT id FROM planner.content_items WHERE id=${taskId} AND project_id=${projectId} FOR UPDATE`;
    await tx.$queryRaw`SELECT c.id FROM planner.social_channels c JOIN planner.content_items t ON t.channel_id=c.id WHERE t.id=${taskId} AND t.project_id=${projectId} FOR SHARE OF c`;
    await tx.$queryRaw`SELECT a.id FROM planner.image_assets a JOIN planner.content_items t ON t.selected_asset_id=a.id WHERE t.id=${taskId} AND t.project_id=${projectId} FOR SHARE OF a`;
    await tx.$queryRaw`SELECT d.id FROM planner.art_direction_decisions d JOIN planner.image_assets a ON a.decision_id=d.id JOIN planner.content_items t ON t.selected_asset_id=a.id WHERE t.id=${taskId} AND t.project_id=${projectId} FOR SHARE OF d`;
}
async function currentProof(tx:Prisma.TransactionClient,raw:unknown,projectId:number,userId:number,deps:VkRemoteReleaseDependencies):Promise<VkRemoteReleaseProof>{
    const{task,assetSha256,accountId}=checkedRemoteReleaseTask(raw),config=deps.config();
    if(task.project_id!==projectId||!config||config.projectId!==projectId||config.accountId!==accountId)throw Error('[VK_REMOTE_RELEASE_ROUTE_MISMATCH]');
    await requireOwner(tx,projectId,userId);
    const decision=await tx.artDirectionDecision.findFirst({where:{id:task.selected_asset.decision_id,project_id:projectId,content_item_id:task.id,
        source_content_revision:task.accepted_revision,status:'active',placement:task.visual_placement,channel:VK_REMOTE_RELEASE_PLATFORM,decision:{in:task.visual_placement==='clip'?['GENERATE','SOURCE_REQUIRED','MANUAL_ASSET_REQUIRED']:[VK_REMOTE_RELEASE_ART_ACTION]}},select:{id:true,decision_version:true,status:true,placement:true,decision:true}});
    if(!decision||decision.status!=='active'||decision.decision_version!==task.visual_decision_version||decision.placement!==task.visual_placement||!(task.visual_placement==='clip'?['GENERATE','SOURCE_REQUIRED','MANUAL_ASSET_REQUIRED']:[VK_REMOTE_RELEASE_ART_ACTION]).includes(decision.decision))throw Error('[VK_REMOTE_RELEASE_DECISION_MISMATCH]');
    return{protocol:'vk-remote-owner-release/1',project_id:projectId,task_id:task.id,channel_id:task.channel_id,
        content_revision:task.content_revision,accepted_revision:task.accepted_revision,body_sha256:remoteReleaseHash(task.draft_text),
        selected_asset_id:task.selected_asset_id,asset_sha256:assetSha256,decision_id:decision.id,decision_version:decision.decision_version,
        schedule_at:task.schedule_at.toISOString(),publish_at:task.publish_at.toISOString(),manifest_checksum:await deps.manifest(projectId,userId,tx),
        account_id:config.accountId,installation_id:config.installationId,endpoint_sha256:remoteReleaseHash(config.endpoint),asset_url_sha256:remoteReleaseHash(task.selected_asset.file_url),
        placement:task.visual_placement,publication_mode:'owner_released',published:false,explicit_send_required:true};
}
async function assertNoHistory(tx:Prisma.TransactionClient,projectId:number,taskId:number):Promise<void>{
    if(await tx.deliveryAttempt.findFirst({where:{project_id:projectId,content_item_id:taskId}}))throw Error('[DELIVERY_ATTEMPT_EXISTS]');
    if(await tx.workItem.findFirst({where:{project_id:projectId,content_item_id:taskId,kind:{in:['browser_publish','provider_publish']},state:{notIn:['completed','cancelled']}}}))throw Error('[PUBLICATION_ALREADY_QUEUED]');
}
/** Verify again inside the sender's claim transaction. No send, queue, credential or policy-clearance port exists. */
export async function assertVkRemoteRelease(tx:Prisma.TransactionClient,task:unknown,projectId:number,deps?:VkRemoteReleaseDependencies):Promise<void>{
    const parsed=checkedRemoteReleaseTask(task);
    await locks(tx,projectId,parsed.task.id);
    await assertNoHistory(tx,projectId,parsed.task.id);
    const row=await tx.workflowEvent.findFirst({where:{project_id:projectId,content_item_id:parsed.task.id,command:VK_REMOTE_RELEASE_COMMAND},orderBy:{id:'desc'}});
    const owner=row&&typeof row.actor_id==='string'?/^user:([1-9]\d*)$/.exec(row.actor_id):null,proof=remoteReleaseProof.safeParse(row?.after_state);
    if(!owner||!proof.success)throw Error('[VK_REMOTE_RELEASE_PROOF_MISMATCH]');
    const dependencies=deps??await productionDependencies();
    const fresh=await tx.contentItem.findFirst({where:{id:parsed.task.id,project_id:projectId},include:{channel:true,selected_asset:true,publication_fact:true}});
    const expected=await currentProof(tx,fresh,projectId,Number(owner[1]),dependencies);
    const supplied=await currentProof(tx,task,projectId,Number(owner[1]),dependencies);
    if(JSON.stringify(expected)!==JSON.stringify(supplied))throw Error('[VK_REMOTE_RELEASE_PACKAGE_CHANGED]');
    if(parsed.task.publication_mode!=='owner_released'||JSON.stringify(proof.data)!==JSON.stringify(remoteReleaseProof.parse(expected)))throw Error('[VK_REMOTE_RELEASE_PROOF_MISMATCH]');
}
export async function releaseVkRemoteTask(input:unknown,principal:Readonly<RemotePrincipal>|null|undefined,deps:VkRemoteReleaseDependencies):Promise<VkRemoteReleaseProof>{
    const args=vkRemoteReleaseInput.parse(input);
    if(!principal||!Number.isSafeInteger(principal.userId)||principal.userId<=0||principal.actorId!==`user:${principal.userId}`
        ||!['owner','publisher'].includes(principal.profile??'')||(principal.projectId!==undefined&&principal.projectId!==args.projectId))throw Error('[OWNER_REQUIRED]');
    return deps.transaction(async tx=>{
        await locks(tx,args.projectId,args.taskId);await requireOwner(tx,args.projectId,principal.userId);
        const prior=await tx.workflowEvent.findFirst({where:{project_id:args.projectId,actor_id:principal.actorId,command:VK_REMOTE_RELEASE_COMMAND,idempotency_key:args.idempotencyKey}});
        const requestHash=remoteReleaseHash(JSON.stringify(args));
        if(prior&&(!prior.before_state||typeof prior.before_state!=='object'||Array.isArray(prior.before_state)||prior.before_state.request_hash!==requestHash))throw Error('[IDEMPOTENCY_CONFLICT]');
        const raw=await tx.contentItem.findFirst({where:{id:args.taskId,project_id:args.projectId},include:{channel:true,selected_asset:true,publication_fact:true}});
        const expected=await currentProof(tx,raw,args.projectId,principal.userId,deps),{task}=checkedRemoteReleaseTask(raw);
        if(expected.channel_id!==args.expectedChannelId||expected.accepted_revision!==args.expectedAcceptedRevision||expected.body_sha256!==args.expectedBodySha256
            ||expected.selected_asset_id!==args.expectedSelectedAssetId||expected.asset_sha256!==args.expectedAssetSha256||expected.decision_id!==args.expectedDecisionId
            ||expected.decision_version!==args.expectedDecisionVersion||expected.schedule_at!==args.expectedScheduleAt||expected.publish_at!==args.expectedPublishAt
            ||expected.manifest_checksum!==args.expectedManifestChecksum)throw Error('[VK_REMOTE_RELEASE_PACKAGE_CHANGED]');
        if(prior){await assertVkRemoteRelease(tx,raw,args.projectId,deps);return remoteReleaseProof.parse(prior.after_state);}
        if(task.publication_mode!=='approval_required')throw Error('[VK_REMOTE_RELEASE_MODE_MISMATCH]');
        await assertNoHistory(tx,args.projectId,args.taskId);
        const changed=await tx.contentItem.updateMany({where:{id:args.taskId,project_id:args.projectId,channel_id:expected.channel_id,
            publication_mode:'approval_required',status:'ready_for_execution',handoff_state:'ready',text_state:'accepted',visual_state:'APPROVED',
            content_revision:expected.content_revision,accepted_revision:expected.accepted_revision,selected_asset_id:expected.selected_asset_id,
            visual_decision_version:expected.decision_version,schedule_at:task.schedule_at,publish_at:task.publish_at},data:{publication_mode:'owner_released'}});
        if(changed.count!==1)throw Error('[VK_REMOTE_RELEASE_CAS_CONFLICT]');
        await tx.workflowEvent.create({data:{project_id:args.projectId,content_item_id:args.taskId,actor_id:principal.actorId,
            command:VK_REMOTE_RELEASE_COMMAND,idempotency_key:args.idempotencyKey,before_state:{request_hash:requestHash,approval_reference:args.approvalReference},after_state:{...expected}}});
        return expected;
    });
}
export async function productionDependencies():Promise<VkRemoteReleaseDependencies>{
    const[{default:db},{loadAgentWorkspaceManifest},{resolveVkRemoteDeliveryConfig}]=await Promise.all([import('../db'),import('./agent_workspace_manifest.service'),import('./vk_remote_delivery.client')]);
    return{transaction:work=>db.$transaction(work,{isolationLevel:'Serializable',maxWait:5000,timeout:15000}),
        manifest:async(projectId,userId,tx)=>(await loadAgentWorkspaceManifest(projectId,userId,tx)).checksum,config:()=>resolveVkRemoteDeliveryConfig()};
}
export async function releaseVkRemoteTaskWithPrisma(args:VkRemoteReleaseInput,principal:Readonly<RemotePrincipal>|null|undefined):Promise<VkRemoteReleaseProof>{
    return releaseVkRemoteTask(args,principal,await productionDependencies());
}
