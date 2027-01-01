import { z } from 'zod';
import type { RemotePrincipal } from '../mcp/remote-auth';
import {
    UNIFIED_APPROVE_COMMAND,
    approvePublicationInput,
    computePublicationPackageHash,
    extractAssetSha256,
    preparePublicationInput,
    publishPublicationInput,
    reconcilePublicationInput,
    resolvePublicationPlacement,
} from './unified_publication_contract';

export interface UnifiedTaskRecord {
    id: number;
    project_id: number;
    channel_id: number | null;
    status: string;
    handoff_state: string | null;
    text_state: string | null;
    visual_state: string | null;
    visual_placement: string | null;
    publication_mode: string | null;
    draft_text: string | null;
    published_link: string | null;
    assets?: unknown;
    channel: { id: number; project_id: number; name: string; type: string; is_active: boolean; config: unknown } | null;
    selected_asset: { id: number; status: string; placement: string | null; file_url: string; provenance: unknown } | null;
    publication_fact: { id: number; outcome: string; permalink: string | null; published_at: string | Date } | null;
}

export interface UnifiedAttemptRecord {
    id: number;
    project_id: number;
    content_item_id: number;
    status: string;
    failure_stage?: string | null;
}

export interface UnifiedApprovalEvent {
    idempotency_key: string | null;
    after_state: unknown;
}

export interface UnifiedDispatchOutcome {
    outcome: 'published' | 'blocked' | 'failed_before_submit' | 'uncertain_after_submit';
    transport_event?:import('./publication_trace').PublicationBoundaryEvent;
    traceId?:string;
    diagnostic?:import('./publication_trace').DeliveryDiagnostic;
    permalink?: string | null;
    factId?: number;
    reason?: string;
    message?: string;
    remediation?: string;
    retryAllowed?: boolean;
    receipt_verified?:boolean;
    operatorDiagnostic?:{code:string;summary:string;actions:string[];retryAllowed:false;reconciliationOnly:true;guardFailures?:ReadonlyArray<{code:string;summary:string}>;editorInspection?:import('./dzen_editor_diagnostic').DzenEditorInspection};
}

export interface UnifiedPublicationDeps {
    transaction<T>(work: (tx: UnifiedPublicationDeps) => Promise<T>): Promise<T>;
    getMember(projectId: number, userId: number): Promise<{ role: string; isDemo: boolean } | null>;
    getTask(projectId: number, taskId: number): Promise<UnifiedTaskRecord | null>;
    isAdapterReady(projectId: number, task: UnifiedTaskRecord): Promise<boolean>;
    findApprovalEvent(projectId: number, taskId: number, idempotencyKey?: string): Promise<UnifiedApprovalEvent | null>;
    setOwnerReleased(projectId: number, taskId: number): Promise<number>;
    recordEvent(event: {
        project_id: number;
        content_item_id: number;
        actor_id: string;
        command: string;
        idempotency_key: string;
        after_state: Record<string, unknown>;
    }): Promise<void>;
    listAttempts(projectId: number, taskId: number): Promise<UnifiedAttemptRecord[]>;
    dispatch(task: UnifiedTaskRecord, idempotencyKey: string,actorId?:string): Promise<UnifiedDispatchOutcome>;
    reconcileDzenRemote?(task:UnifiedTaskRecord,actorId:string,continuePreSubmit?:boolean):Promise<UnifiedDispatchOutcome & {state:string}>;
    recordManualReconciliation(projectId: number, taskId: number, permalink: string): Promise<{ id: number; permalink: string | null }>;
    buildHandoffPack?(task: UnifiedTaskRecord): unknown;
    reconcileRemoteAbsent?(task: UnifiedTaskRecord): Promise<{ resolved: boolean; previousState: string | null }>;
    recoverRemoteAbsence?(task: UnifiedTaskRecord, actorId: string): Promise<{
        state: 'RECONCILED_ABSENT'; retryAllowed: true; remoteResolved: true;
        previousState: string | null; ownerReleaseRequired: true;
    }>;
    reconcileVerifiedRemote?(task:UnifiedTaskRecord,traceId:string,claimedPublicUrl:string|undefined,actorId:string):Promise<{
        state:'VERIFIED'|'NEEDS_OWNER_ATTESTATION'|'IDENTITY_UNCONFIRMED';retryAllowed:false;factId?:number;permalink?:string;
    }>;
}

const approvalStateSchema = z.object({ package_hash: z.string().regex(/^[a-f0-9]{64}$/) });

function requirePrincipal(principal: Readonly<RemotePrincipal> | null | undefined, projectId: number): { userId: number; actorId: string } {
    if (!principal || !Number.isSafeInteger(principal.userId) || principal.userId <= 0
        || principal.actorId !== `user:${principal.userId}`
        || (principal.projectId !== undefined && principal.projectId !== projectId)) {
        throw Error('[OWNER_REQUIRED]');
    }
    return { userId: principal.userId, actorId: principal.actorId };
}

async function requireOwner(deps: UnifiedPublicationDeps, projectId: number, principal: Readonly<RemotePrincipal> | null | undefined) {
    const identity = requirePrincipal(principal, projectId);
    const member = await deps.getMember(projectId, identity.userId);
    if (!member || member.role !== 'owner' || member.isDemo) throw Error('[OWNER_REQUIRED]');
    return identity;
}

function taskPackageHash(task: UnifiedTaskRecord): string {
    if (!task.channel || !task.channel_id || !task.draft_text?.trim()) throw Error('[PUBLICATION_TASK_INCOMPLETE]');
    return computePublicationPackageHash({
        projectId: task.project_id,
        taskId: task.id,
        channelId: task.channel_id,
        placement: resolvePublicationPlacement(task.visual_placement),
        text: task.draft_text,
        mediaSha256: task.selected_asset ? extractAssetSha256(task.selected_asset.provenance) : null,
    });
}

export async function preparePublication(
    input: unknown,
    principal: Readonly<RemotePrincipal> | null | undefined,
    deps: UnifiedPublicationDeps
) {
    const { projectId, taskId } = preparePublicationInput.parse(input);
    requirePrincipal(principal, projectId);
    const task = await deps.getTask(projectId, taskId);
    if (!task) throw Error('[TASK_NOT_FOUND]');
    const blockers: string[] = [];
    if (!task.channel || !task.channel.is_active) blockers.push('CHANNEL_INACTIVE');
    if (!task.draft_text?.trim()) blockers.push('TEXT_MISSING');
    const adapterReady = task.channel ? await deps.isAdapterReady(projectId, task) : false;
    if (!adapterReady) blockers.push('ADAPTER_NOT_READY');
    const packageHash = blockers.includes('CHANNEL_INACTIVE') || blockers.includes('TEXT_MISSING') ? null : taskPackageHash(task);
    const approval = await deps.findApprovalEvent(projectId, taskId);
    const parsedApproval = approvalStateSchema.safeParse(approval?.after_state);
    const handoffPack = deps.buildHandoffPack ? deps.buildHandoffPack(task) : undefined;
    return {
        projectId,
        taskId,
        packageHash,
        channel: task.channel ? { id: task.channel.id, name: task.channel.name, type: task.channel.type } : null,
        placement: resolvePublicationPlacement(task.visual_placement),
        textPreview: (task.draft_text ?? '').trim().slice(0, 200),
        hasMedia: Boolean(task.selected_asset),
        adapterReady,
        blockers,
        approved: Boolean(packageHash && parsedApproval.success && parsedApproval.data.package_hash === packageHash && task.publication_mode === 'owner_released'),
        published: Boolean(task.publication_fact?.outcome === 'published' || task.published_link),
        permalink: task.publication_fact?.permalink ?? task.published_link ?? null,
        ...(handoffPack !== undefined ? { handoffPack } : {}),
    };
}

export async function approvePublication(
    input: unknown,
    principal: Readonly<RemotePrincipal> | null | undefined,
    deps: UnifiedPublicationDeps
) {
    const args = approvePublicationInput.parse(input);
    const identity = await deps.transaction(async (tx) => {
        const owner = await requireOwner(tx, args.projectId, principal);
        const task = await tx.getTask(args.projectId, args.taskId);
        if (!task) throw Error('[TASK_NOT_FOUND]');
        const currentHash = taskPackageHash(task);
        if (currentHash !== args.packageHash) throw Error('[PACKAGE_CHANGED]');
        const existing = await tx.findApprovalEvent(args.projectId, args.taskId, args.idempotencyKey);
        if (existing) {
            const parsed = approvalStateSchema.safeParse(existing.after_state);
            if (!parsed.success || parsed.data.package_hash !== args.packageHash) throw Error('[IDEMPOTENCY_CONFLICT]');
            return owner;
        }
        await tx.setOwnerReleased(args.projectId, args.taskId);
        await tx.recordEvent({
            project_id: args.projectId,
            content_item_id: args.taskId,
            actor_id: owner.actorId,
            command: UNIFIED_APPROVE_COMMAND,
            idempotency_key: args.idempotencyKey,
            after_state: { protocol: 'unified-publication-approval/1', package_hash: currentHash },
        });
        return owner;
    });

    if (args.publishNow) {
        const pub = await publishPublication(
            { projectId: args.projectId, taskId: args.taskId, packageHash: args.packageHash, idempotencyKey: args.idempotencyKey },
            principal,
            deps
        );
        return {
            approved: true,
            approvedBy: identity.actorId,
            packageHash: args.packageHash,
            published: pub.outcome === 'published' || pub.outcome === 'already_published',
            ...pub,
        };
    }
    return { approved: true, approvedBy: identity.actorId, packageHash: args.packageHash, published: false };
}

export async function publishPublication(
    input: unknown,
    principal: Readonly<RemotePrincipal> | null | undefined,
    deps: UnifiedPublicationDeps
) {
    const args = publishPublicationInput.parse(input);
    requirePrincipal(principal, args.projectId);
    const task = await deps.getTask(args.projectId, args.taskId);
    if (!task) throw Error('[TASK_NOT_FOUND]');
    if (task.publication_fact?.outcome === 'published' || task.published_link) {
        return { outcome: 'already_published' as const, permalink: task.publication_fact?.permalink ?? task.published_link, factId: task.publication_fact?.id };
    }
    const currentHash = taskPackageHash(task);
    if (currentHash !== args.packageHash) throw Error('[PACKAGE_CHANGED]');
    const approval = await deps.findApprovalEvent(args.projectId, args.taskId);
    const parsedApproval = approvalStateSchema.safeParse(approval?.after_state);
    if (!parsedApproval.success || parsedApproval.data.package_hash !== currentHash || task.publication_mode !== 'owner_released') {
        throw Error('[APPROVAL_REQUIRED]');
    }
    const attempts = await deps.listAttempts(args.projectId, args.taskId);
    if (attempts.some((a) => a.status === 'uncertain' && a.failure_stage !== 'before_submit')) {
        return { outcome: 'uncertain_after_submit' as const, retryAllowed: false, reason: 'RECONCILIATION_REQUIRED' };
    }
    return deps.dispatch(task, args.idempotencyKey,requirePrincipal(principal,args.projectId).actorId);
}

export async function reconcilePublication(
    input: unknown,
    principal: Readonly<RemotePrincipal> | null | undefined,
    deps: UnifiedPublicationDeps
) {
    const args = reconcilePublicationInput.parse(input);
    const owner = await requireOwner(deps, args.projectId, principal);
    const task = await deps.getTask(args.projectId, args.taskId);
    if (!task) throw Error('[TASK_NOT_FOUND]');
    if(args.continuePreSubmit&&!['dzen','zen','zen_article'].includes(task.channel?.type??''))throw Error('[DZEN_CONTINUATION_SCOPE_REQUIRED]');
    if(['dzen','zen','zen_article'].includes(task.channel?.type??'')&&deps.reconcileDzenRemote&&!args.confirmedAbsent&&!args.confirmedPermalink){
        if(task.publication_fact?.outcome==='published')return{state:'ALREADY_PUBLISHED' as const,retryAllowed:false,factId:task.publication_fact.id,permalink:task.publication_fact.permalink};
        return deps.reconcileDzenRemote(task,owner.actorId,args.continuePreSubmit===true);
    }
    if(args.verifyExisting){
        if(task.publication_fact?.outcome==='published')return{state:'ALREADY_PUBLISHED' as const,retryAllowed:false,factId:task.publication_fact.id,permalink:task.publication_fact.permalink};
        if(!args.traceId||!deps.reconcileVerifiedRemote)throw Error('[VK_VERIFICATION_UNAVAILABLE]');
        return deps.reconcileVerifiedRemote(task,args.traceId,args.confirmedPermalink,owner.actorId);
    }
    if (task.publication_fact?.outcome === 'published' || task.published_link) {
        return { state: 'ALREADY_PUBLISHED' as const, retryAllowed: false, permalink: task.publication_fact?.permalink ?? task.published_link };
    }
    if (args.confirmedPermalink) {
        const fact = await deps.recordManualReconciliation(args.projectId, args.taskId, args.confirmedPermalink);
        return { state: 'RECONCILED_PUBLISHED' as const, retryAllowed: false, factId: fact.id, permalink: fact.permalink };
    }
    if (args.confirmedAbsent) {
        if (task.channel?.type === 'vk' && deps.recoverRemoteAbsence) {
            return deps.recoverRemoteAbsence(task, owner.actorId);
        }
        const remote = deps.reconcileRemoteAbsent
            ? await deps.reconcileRemoteAbsent(task)
            : { resolved: false, previousState: null };
        await deps.recordEvent({
            project_id: args.projectId,
            content_item_id: args.taskId,
            actor_id: owner.actorId,
            command: 'ba_reconcile_publication',
            idempotency_key: `reconcile-absent:${args.projectId}:${args.taskId}:${Date.now()}`,
            after_state: { resolution: 'owner_confirmed_absent', remote_resolved: remote.resolved, previous_state: remote.previousState },
        });
        return {
            state: remote.resolved ? 'RECONCILED_ABSENT' as const : 'RECONCILIATION_REQUIRED' as const,
            retryAllowed: remote.resolved,
            remoteResolved: remote.resolved,
            previousState: remote.previousState,
        };
    }
    const attempts = await deps.listAttempts(args.projectId, args.taskId);
    const latest = attempts[attempts.length - 1];
    if (!latest) return { state: 'NO_ATTEMPTS' as const, retryAllowed: true };
    if (latest.failure_stage === 'before_submit' || latest.status === 'failed_before_submit') {
        return { state: 'FAILED_BEFORE_SUBMIT' as const, retryAllowed: true, attemptId: latest.id };
    }
    return { state: 'UNCERTAIN_AFTER_SUBMIT' as const, retryAllowed: false, attemptId: latest.id };
}
