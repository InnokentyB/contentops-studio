import {reconcileOwnerObservedVk} from './vk_owner_observed_reconciliation';
import {persistPublicationTrace} from './publication_trace';
import {publicationRemoteFailureOutcome} from './publication_remote_outcome';
import prisma from '../db';
import { isVkRemoteDeliveryReady, deliverVkViaRemoteAdapter, reconcileAbsentVkRemoteTask } from './vk_remote_delivery.client';
import { isDzenRemoteDeliveryReady, deliverDzenViaRemoteAdapter } from './dzen_remote_delivery.client';
import { isDzenPublicationPlatform } from './vk_publication_route_contract';
import { publishDirect } from './mcp_publication/direct_publish';
import { UNIFIED_APPROVE_COMMAND } from './unified_publication_contract';
import type { UnifiedDispatchOutcome, UnifiedPublicationDeps, UnifiedTaskRecord } from './unified_publication.service';
import type { Prisma } from '@prisma/client';
import {reconcileVerifiedVkPublication} from './vk_verified_reconciliation';
import {recoverAbsentVkPublication,vkAbsenceRecoveryDependencies} from './vk_absence_recovery';

function createDeps(client: Prisma.TransactionClient | typeof prisma): UnifiedPublicationDeps {
    return {
        transaction<T>(work: (tx: UnifiedPublicationDeps) => Promise<T>): Promise<T> {
            return prisma.$transaction((tx) => work(createDeps(tx)), { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
        },
        async getMember(projectId, userId) {
            const m = await client.projectMember.findUnique({
                where: { project_id_user_id: { project_id: projectId, user_id: userId } },
                select: { role: true, user: { select: { is_demo: true } } },
            });
            return m ? { role: m.role, isDemo: m.user.is_demo } : null;
        },
        async getTask(projectId, taskId): Promise<UnifiedTaskRecord | null> {
            const row = await client.contentItem.findFirst({
                where: { id: taskId, project_id: projectId },
                include: { channel: true, selected_asset: true, publication_fact: true },
            });
            return row?{...row,publication_fact:row.publication_fact?{...row.publication_fact,permalink:row.publication_fact.public_url}:null} as UnifiedTaskRecord:null;
        },
        async isAdapterReady(projectId, task) {
            if (!task.channel || !task.channel.is_active) return false;
            if (task.channel.type === 'vk') {
                return isVkRemoteDeliveryReady(projectId, task.channel.config as Record<string, unknown> | null | undefined);
            }
            if (isDzenPublicationPlatform(task.channel.type)) {
                return isDzenRemoteDeliveryReady(projectId, task.channel.config as Record<string, unknown> | null | undefined);
            }
            return true;
        },
        async findApprovalEvent(projectId, taskId, idempotencyKey) {
            return client.workflowEvent.findFirst({
                where: {
                    project_id: projectId,
                    content_item_id: taskId,
                    command: UNIFIED_APPROVE_COMMAND,
                    ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
                },
                orderBy: { id: 'desc' },
                select: { idempotency_key: true, after_state: true },
            });
        },
        async setOwnerReleased(projectId, taskId) {
            const updated = await client.contentItem.updateMany({
                where: { id: taskId, project_id: projectId },
                data: { publication_mode: 'owner_released' },
            });
            return updated.count;
        },
        async recordEvent(event) {
            await client.workflowEvent.create({
                data: {
                    project_id: event.project_id,
                    content_item_id: event.content_item_id,
                    actor_id: event.actor_id,
                    command: event.command,
                    idempotency_key: event.idempotency_key,
                    after_state: event.after_state as Prisma.InputJsonValue,
                },
            });
        },
        async listAttempts(projectId, taskId) {
            const rows = await client.deliveryAttempt.findMany({
                where: { project_id: projectId, content_item_id: taskId },
                orderBy: { id: 'asc' },
                select: { id: true, project_id: true, content_item_id: true, status: true },
            });
            return rows;
        },
        async dispatch(task, idempotencyKey): Promise<UnifiedDispatchOutcome> {
            if (!task.channel) throw Error('[CHANNEL_INACTIVE]');
            if (task.channel.type === 'vk') {
                try {
                    const res = await deliverVkViaRemoteAdapter({
                        projectId: task.project_id,
                        taskId: task.id,
                        channel: { id: task.channel.id, config: (task.channel.config ?? {}) as Record<string, unknown> },
                        text: task.draft_text ?? '',
                        imageUrl: task.visual_placement !== 'clip' ? task.selected_asset?.file_url : undefined,
                        videoUrl: task.visual_placement === 'clip' ? task.selected_asset?.file_url : undefined,
                        placement: task.visual_placement === 'clip' ? 'clip' : 'feed',
                        idempotencyKey,
                    },{onTrace:event=>persistPublicationTrace(client,event)});
                    return { outcome: 'published', permalink: res.publishedLink,traceId:res.traceId,diagnostic:res.diagnostic };
                } catch (err: unknown) {
                    return publicationRemoteFailureOutcome(err);
                }
            }
            if (isDzenPublicationPlatform(task.channel.type)) {
                try {
                    const rawText = task.draft_text ?? '';
                    const isPost = task.visual_placement === 'feed' || task.visual_placement === 'post';
                    const firstLine = rawText.split(/\r?\n/, 1)[0]?.replace(/^#+\s*/, '').trim() ?? '';
                    const res = await deliverDzenViaRemoteAdapter({
                        projectId: task.project_id,
                        taskId: task.id,
                        channel: {
                            id: task.channel.id,
                            type: task.channel.type,
                            config: (task.channel.config ?? {}) as Record<string, unknown>,
                        },
                        placement: isPost ? 'post' : 'article',
                        title: isPost ? undefined : firstLine,
                        text: rawText,
                        imageUrl: task.selected_asset?.file_url,
                        idempotencyKey,
                    });
                    return { outcome: 'published', permalink: res.publishedLink };
                } catch (err: unknown) {
                    const msg = err instanceof Error ? err.message : '';
                    const pre = /^\[DZEN_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:([A-Z0-9_]+)\]/.exec(msg);
                    if (pre) return { outcome: 'failed_before_submit', reason: pre[1], retryAllowed: true };
                    return { outcome: 'uncertain_after_submit', reason: 'DZEN_PUBLICATION_UNCERTAIN', retryAllowed: false };
                }
            }
            const direct = await publishDirect({
                projectId: task.project_id,
                channelId: task.channel.id,
                text: task.draft_text ?? '',
                imageUrl: task.selected_asset?.file_url,
            });
            const permalink = typeof direct === 'object' && direct && 'published_link' in direct && typeof direct.published_link === 'string'
                ? direct.published_link
                : null;
            return { outcome: permalink ? 'published' : 'uncertain_after_submit', permalink };
        },
        async recordManualReconciliation(projectId, taskId, permalink) {
            const task=await client.contentItem.findFirst({where:{id:taskId,project_id:projectId},select:{channel:{select:{type:true}}}});
            if(!task?.channel)throw Error('[PUBLICATION_TASK_NOT_FOUND]');
            if(task.channel?.type==='vk')throw Error('[CANONICAL_FACT_RECONCILIATION_REQUIRED] Verified VK canonical fact lifecycle is required; task status/link cannot substitute for a fact');
            const changed=await client.contentItem.updateMany({
                where: { id: taskId, project_id: projectId, channel:{type:{not:'vk'}} },
                data: { published_link: permalink, status: 'published' },
            });
            if(changed.count!==1)throw Error('[CANONICAL_FACT_RECONCILIATION_REQUIRED] Channel binding changed; no publication success recorded');
            return { id: taskId, permalink };
        },
        async reconcileRemoteAbsent(task) {
            if (task.channel?.type === 'vk') {
                return reconcileAbsentVkRemoteTask({
                    projectId: task.project_id,
                    taskId: task.id,
                    channelConfig: (task.channel.config ?? {}) as Record<string, unknown>,
                });
            }
            return { resolved: false, previousState: null };
        },
        async recoverRemoteAbsence(task,actorId) {
            return recoverAbsentVkPublication({projectId:task.project_id,taskId:task.id,actorId},vkAbsenceRecoveryDependencies(prisma));
        },
        async reconcileOwnerObserved(task,input){
            if(task.channel?.type!=='vk'||!input.traceId||!input.confirmedPermalink||!input.ownerAttestation)throw Error('[OWNER_NATIVE_INPUT_INVALID]');
            return reconcileOwnerObservedVk({projectId:task.project_id,taskId:task.id,traceId:input.traceId,claimedPublicUrl:input.confirmedPermalink,...input.ownerAttestation});
        },
        async reconcileVerifiedRemote(task,traceId,claimedPublicUrl,actorId){
            if(task.channel?.type!=='vk')throw Error('[VK_VERIFICATION_UNAVAILABLE]');
            return reconcileVerifiedVkPublication({projectId:task.project_id,taskId:task.id,traceId,claimedPublicUrl,actorId});
        },
    };
}

export function productionUnifiedPublicationDeps(): UnifiedPublicationDeps {
    return createDeps(prisma);
}
