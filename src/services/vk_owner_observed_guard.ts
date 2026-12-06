import type {Prisma} from '@prisma/client';
import {requirePublicationPrincipal} from '../mcp/publication-principal';
import {loadAgentWorkspaceManifest} from './agent_workspace_manifest.service';
import {vkVerificationSnapshot} from './vk_verified_reconciliation';
import {ownerManualDigest} from './owner_manual_publication_contract';
import type {OwnerObservedAttestation} from './unified_publication_contract';
export interface OwnerObservedScope extends OwnerObservedAttestation {projectId:number;taskId:number;traceId:string;claimedPublicUrl:string}
/** Limited Publisher accounting uses actual, locked Owner membership; never a supplied actor/profile. */
export async function ownerObservedPrincipal(tx:Prisma.TransactionClient,projectId:number):Promise<{userId:number;actorId:string}> {
    const p=requirePublicationPrincipal(projectId);
    if(!['owner','publisher'].includes(p.profile??''))throw Error('[OWNER_REQUIRED]');
    const users=await tx.$queryRaw<Array<{is_demo:boolean}>>`SELECT is_demo FROM planner.users WHERE id=${p.userId} FOR SHARE`;
    const members=await tx.$queryRaw<Array<{role:string}>>`SELECT role FROM planner.project_members WHERE project_id=${projectId} AND user_id=${p.userId} FOR SHARE`;
    if(users.length!==1||users[0].is_demo||members.length!==1||members[0].role!=='owner')throw Error('[OWNER_REQUIRED]');
    return{userId:p.userId,actorId:p.actorId};
}
/** Exact canonical Clip identity, never wall/video conversion or caller-derived provider proof. */
export function ownerObservedUrl(raw:string,accountId:string):{objectId:string;publicUrl:string} {
    const url=new URL(raw);
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||url.href!==raw
        ||!['vk.com','vk.ru'].includes(url.hostname)||!new RegExp(`^/clip${accountId}_[1-9]\\d*$`).test(url.pathname))throw Error('[OWNER_NATIVE_OBJECT_MISMATCH]');
    return{objectId:url.pathname.slice(1),publicUrl:`https://vk.com${url.pathname}`};
}
/** Lock the local accepted package, active channel and selected asset while constructing the snapshot. */
export async function ownerObservedPacket(tx:Prisma.TransactionClient,input:OwnerObservedScope) {
    const principal=await ownerObservedPrincipal(tx,input.projectId);
    await tx.$queryRaw`SELECT id FROM planner.content_items WHERE project_id=${input.projectId} AND id=${input.taskId} FOR UPDATE`;
    const state=await vkVerificationSnapshot(tx,{...input,actorId:principal.actorId});
    const channel=state.task.channel,asset=state.task.selected_asset;
    if(!channel||!asset)throw Error('[OWNER_NATIVE_SCOPE_CHANGED]');
    await tx.$queryRaw`SELECT id FROM planner.social_channels WHERE id=${channel.id} AND project_id=${input.projectId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM planner.image_assets WHERE id=${asset.id} AND project_id=${input.projectId} AND content_item_id=${input.taskId} FOR SHARE`;
    const manifest=(await loadAgentWorkspaceManifest(input.projectId,principal.userId,tx)).checksum;
    if(state.revision!==input.expectedAcceptedRevision||state.packageHash!==input.expectedPackageHash||manifest!==input.expectedManifestChecksum)throw Error('[OWNER_NATIVE_SCOPE_CHANGED]');
    const identity=ownerObservedUrl(input.claimedPublicUrl,state.accountId);
    return{principal,state,identity,manifest,scopeSha:ownerManualDigest(state)};
}
