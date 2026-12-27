import type { RemotePrincipal } from '../mcp/remote-auth';
import { computePublicationPackageHash, extractAssetSha256, UNIFIED_APPROVE_COMMAND } from './unified_publication_contract';
import { publishPublication, type UnifiedPublicationDeps, type UnifiedTaskRecord } from './unified_publication.service';

export const DEFAULT_MAX_LATENESS_MS = 15 * 60 * 1000;
export const MISSED_WINDOW_COMMAND = 'scheduler_due_slot_missed_window';
const SCHEDULER_SYSTEM_ACTOR = 'system:scheduler';
const ASC_SORT_ORDER = 'asc' as const;

export interface DueSlotCandidate {
    task: UnifiedTaskRecord;
    dueAt: Date;
}

export interface DueSlotApproval {
    actorId: string;
    packageHash: string;
}

export interface DueSlotSchedulerDeps {
    now(): Date;
    maxLatenessMs?: number;
    listDueOwnerReleasedTasks(now: Date): Promise<DueSlotCandidate[]>;
    findLatestApproval(projectId: number, taskId: number): Promise<DueSlotApproval | null>;
    isActiveProjectOwner(projectId: number, actorId: string): Promise<boolean>;
    hasMissedWindowEvent(projectId: number, taskId: number, idempotencyKey: string): Promise<boolean>;
    recordMissedWindowEvent(input: {
        project_id: number;
        content_item_id: number;
        actor_id: string;
        command: string;
        idempotency_key: string;
        after_state: Record<string, unknown>;
    }): Promise<void>;
    unifiedDeps: UnifiedPublicationDeps;
}

export interface DueSlotSweepSummary {
    inspected: number;
    published: number;
    blocked: number;
    missedWindow: number;
    skipped: number;
    uncertain: number;
}

function parseActorUserId(actorId: string): number | null {
    const match = /^user:([1-9]\d*)$/.exec(actorId);
    if (!match) return null;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function buildScheduledIdempotencyKey(projectId: number, taskId: number, packageHash: string): string {
    return `scheduled:${projectId}:${taskId}:${packageHash.slice(0, 16)}`;
}

function buildMissedWindowKey(projectId: number, taskId: number, dueAt: Date): string {
    return `missed-window:${projectId}:${taskId}:${dueAt.toISOString()}`;
}

function computeTaskHash(task: UnifiedTaskRecord): string | null {
    if (!task.channel || !task.channel_id || !task.draft_text?.trim()) return null;
    return computePublicationPackageHash({
        projectId: task.project_id,
        taskId: task.id,
        channelId: task.channel_id,
        placement: task.visual_placement || 'feed',
        text: task.draft_text,
        mediaSha256: task.selected_asset ? extractAssetSha256(task.selected_asset.provenance) : null,
    });
}

export async function runDueSlotSchedulerSweep(deps: DueSlotSchedulerDeps): Promise<DueSlotSweepSummary> {
    const now = deps.now();
    const maxLatenessMs = deps.maxLatenessMs ?? DEFAULT_MAX_LATENESS_MS;
    const candidates = await deps.listDueOwnerReleasedTasks(now);
    const summary: DueSlotSweepSummary = {
        inspected: candidates.length,
        published: 0,
        blocked: 0,
        missedWindow: 0,
        skipped: 0,
        uncertain: 0,
    };

    for (const candidate of candidates) {
        const { task, dueAt } = candidate;
        try {
            if (task.publication_fact?.outcome === 'published' || task.published_link) {
                summary.skipped += 1;
                continue;
            }
            if (dueAt.getTime() > now.getTime()) {
                summary.skipped += 1;
                continue;
            }
            const latenessMs = now.getTime() - dueAt.getTime();
            if (latenessMs > maxLatenessMs) {
                const missedKey = buildMissedWindowKey(task.project_id, task.id, dueAt);
                const alreadyRecorded = await deps.hasMissedWindowEvent(task.project_id, task.id, missedKey);
                if (!alreadyRecorded) {
                    const approval = await deps.findLatestApproval(task.project_id, task.id);
                    const eventActor = approval?.actorId || SCHEDULER_SYSTEM_ACTOR;
                    await deps.recordMissedWindowEvent({
                        project_id: task.project_id,
                        content_item_id: task.id,
                        actor_id: eventActor,
                        command: MISSED_WINDOW_COMMAND,
                        idempotency_key: missedKey,
                        after_state: {
                            due_at: dueAt.toISOString(),
                            observed_at: now.toISOString(),
                            lateness_ms: latenessMs,
                            max_lateness_ms: maxLatenessMs,
                            outcome: 'missed_window',
                        },
                    });
                }
                summary.missedWindow += 1;
                continue;
            }

            const packageHash = computeTaskHash(task);
            if (!packageHash) {
                summary.blocked += 1;
                continue;
            }

            const approval = await deps.findLatestApproval(task.project_id, task.id);
            if (!approval || approval.packageHash !== packageHash) {
                summary.blocked += 1;
                continue;
            }
            const userId = parseActorUserId(approval.actorId);
            if (!userId || !(await deps.isActiveProjectOwner(task.project_id, approval.actorId))) {
                summary.blocked += 1;
                continue;
            }

            const attempts = await deps.unifiedDeps.listAttempts(task.project_id, task.id);
            if (attempts.some((attempt) => attempt.status === 'uncertain' && attempt.failure_stage !== 'before_submit')) {
                summary.uncertain += 1;
                continue;
            }

            const principal: Readonly<RemotePrincipal> = {
                userId,
                actorId: approval.actorId,
                projectId: task.project_id,
                profile: 'owner',
            };

            const outcome = await publishPublication(
                {
                    projectId: task.project_id,
                    taskId: task.id,
                    packageHash,
                    idempotencyKey: buildScheduledIdempotencyKey(task.project_id, task.id, packageHash),
                },
                principal,
                deps.unifiedDeps
            );

            if (outcome.outcome === 'published' || outcome.outcome === 'already_published') {
                summary.published += 1;
            } else if (outcome.outcome === 'uncertain_after_submit') {
                summary.uncertain += 1;
            } else {
                summary.blocked += 1;
            }
        } catch {
            summary.blocked += 1;
        }
    }

    return summary;
}

export function resolveSchedulerMaxLatenessMs(): number {
    const raw = Number(process.env.PUBLICATION_MAX_LATENESS_MS);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_MAX_LATENESS_MS;
}

export async function runProductionDueSlotSweep(): Promise<DueSlotSweepSummary> {
    const [{ default: prisma }, { productionUnifiedPublicationDeps }] = await Promise.all([
        import('../db'),
        import('./unified_publication_prisma'),
    ]);

    return runDueSlotSchedulerSweep({
        now: () => new Date(),
        maxLatenessMs: resolveSchedulerMaxLatenessMs(),
        async listDueOwnerReleasedTasks(now) {
            const rows = await prisma.contentItem.findMany({
                where: {
                    publication_mode: 'owner_released',
                    status: { in: ['planned', 'ready_for_execution'] },
                    published_link: null,
                    publication_fact: { is: null },
                    OR: [
                        { publish_at: { lte: now } },
                        { publish_at: null, schedule_at: { lte: now } },
                    ],
                },
                include: { channel: true, selected_asset: true, publication_fact: true },
                orderBy: [{ publish_at: ASC_SORT_ORDER }, { schedule_at: ASC_SORT_ORDER }, { id: ASC_SORT_ORDER }],
            });
            return rows
                .map((row) => {
                    const dueAt = row.publish_at ?? row.schedule_at;
                    if (!dueAt) return null;
                    return {
                        task: {
                            ...row,
                            publication_fact: null,
                        } as UnifiedTaskRecord,
                        dueAt,
                    };
                })
                .filter((item): item is DueSlotCandidate => item !== null);
        },
        async findLatestApproval(projectId, taskId) {
            const event = await prisma.workflowEvent.findFirst({
                where: {
                    project_id: projectId,
                    content_item_id: taskId,
                    command: UNIFIED_APPROVE_COMMAND,
                },
                orderBy: { id: 'desc' },
                select: { actor_id: true, after_state: true },
            });
            if (!event || !event.after_state || typeof event.after_state !== 'object' || Array.isArray(event.after_state)) {
                return null;
            }
            const state = event.after_state as Record<string, unknown>;
            if (typeof state.package_hash !== 'string' || !/^[a-f0-9]{64}$/.test(state.package_hash)) {
                return null;
            }
            return { actorId: event.actor_id, packageHash: state.package_hash };
        },
        async isActiveProjectOwner(projectId, actorId) {
            const userId = parseActorUserId(actorId);
            if (!userId) return false;
            const member = await prisma.projectMember.findUnique({
                where: { project_id_user_id: { project_id: projectId, user_id: userId } },
                select: { role: true, user: { select: { is_demo: true } } },
            });
            return Boolean(member && member.role === 'owner' && !member.user.is_demo);
        },
        async hasMissedWindowEvent(projectId, taskId, idempotencyKey) {
            const existing = await prisma.workflowEvent.findFirst({
                where: {
                    project_id: projectId,
                    content_item_id: taskId,
                    command: MISSED_WINDOW_COMMAND,
                    idempotency_key: idempotencyKey,
                },
                select: { id: true },
            });
            return Boolean(existing);
        },
        async recordMissedWindowEvent(input) {
            await prisma.workflowEvent.create({
                data: {
                    project_id: input.project_id,
                    content_item_id: input.content_item_id,
                    actor_id: input.actor_id,
                    command: input.command,
                    idempotency_key: input.idempotency_key,
                    after_state: input.after_state as never,
                },
            });
        },
        unifiedDeps: productionUnifiedPublicationDeps(),
    });
}
