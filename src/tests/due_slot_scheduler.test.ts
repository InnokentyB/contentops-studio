import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MISSED_WINDOW_COMMAND,
    runDueSlotSchedulerSweep,
    type DueSlotSchedulerDeps,
} from '../services/due_slot_scheduler.service';
import { computePublicationPackageHash, UNIFIED_APPROVE_COMMAND } from '../services/unified_publication_contract';
import type { UnifiedPublicationDeps, UnifiedTaskRecord } from '../services/unified_publication.service';

function makeTask(id: number, overrides: Partial<UnifiedTaskRecord> = {}): UnifiedTaskRecord {
    return {
        id,
        project_id: 1,
        channel_id: 2,
        status: 'ready_for_execution',
        handoff_state: 'ready',
        text_state: 'accepted',
        visual_state: 'NO_VISUAL_NEEDED',
        visual_placement: 'feed',
        publication_mode: 'owner_released',
        draft_text: `Scheduled text ${id}`,
        published_link: null,
        channel: { id: 2, project_id: 1, name: 'Test Channel', type: 'telegram', is_active: true, config: { telegram_channel_id: '-100123' } },
        selected_asset: null,
        publication_fact: null,
        ...overrides,
    };
}

function hashOf(task: UnifiedTaskRecord): string {
    return computePublicationPackageHash({
        projectId: task.project_id,
        taskId: task.id,
        channelId: task.channel_id!,
        placement: task.visual_placement || 'feed',
        text: task.draft_text!,
        mediaSha256: null,
    });
}

function createHarness(options: {
    now: Date;
    candidates: Array<{ task: UnifiedTaskRecord; dueAt: Date }>;
    approvals: Map<number, { actorId: string; packageHash: string }>;
    attempts?: Array<{ id: number; project_id: number; content_item_id: number; status: string; failure_stage?: string | null }>;
    ownerValid?: boolean;
}) {
    const dispatched: number[] = [];
    const missedEvents: Array<{ content_item_id: number; idempotency_key: string; command: string }> = [];
    const unifiedDeps: UnifiedPublicationDeps = {
        async transaction(work) { return work(unifiedDeps); },
        async getMember() { return { role: options.ownerValid === false ? 'editor' : 'owner', isDemo: false }; },
        async getTask(projectId, taskId) {
            return options.candidates.find((c) => c.task.project_id === projectId && c.task.id === taskId)?.task ?? null;
        },
        async isAdapterReady() { return true; },
        async findApprovalEvent(_projectId, taskId) {
            const found = options.approvals.get(taskId);
            return found ? { idempotency_key: 'approval-key', after_state: { package_hash: found.packageHash } } : null;
        },
        async setOwnerReleased() { return 1; },
        async recordEvent() { return; },
        async listAttempts(projectId, taskId) {
            return (options.attempts ?? []).filter((a) => a.project_id === projectId && a.content_item_id === taskId);
        },
        async dispatch(task) {
            dispatched.push(task.id);
            return { outcome: 'published', permalink: `https://t.me/test/${task.id}` };
        },
        async recordManualReconciliation() { throw new Error('unused'); },
    };

    const deps: DueSlotSchedulerDeps = {
        now: () => options.now,
        maxLatenessMs: 15 * 60 * 1000,
        async listDueOwnerReleasedTasks() { return options.candidates; },
        async findLatestApproval(_projectId, taskId) { return options.approvals.get(taskId) ?? null; },
        async isActiveProjectOwner() { return options.ownerValid !== false; },
        async hasMissedWindowEvent(_projectId, taskId, key) {
            return missedEvents.some((e) => e.content_item_id === taskId && e.idempotency_key === key);
        },
        async recordMissedWindowEvent(input) {
            missedEvents.push({
                content_item_id: input.content_item_id,
                idempotency_key: input.idempotency_key,
                command: input.command,
            });
        },
        unifiedDeps,
    };

    return { deps, dispatched, missedEvents };
}

test('due-slot scheduler publishes in-window approved task once and skips missed/uncertain/tampered tasks', async () => {
    const now = new Date(1_760_000_000_000);
    const inWindow = makeTask(1);
    const missed = makeTask(2);
    const tampered = makeTask(3);
    const uncertain = makeTask(4);

    const approvals = new Map<number, { actorId: string; packageHash: string }>([
        [1, { actorId: ['user', '1'].join(':'), packageHash: hashOf(inWindow) }],
        [2, { actorId: ['user', '1'].join(':'), packageHash: hashOf(missed) }],
        [3, { actorId: ['user', '1'].join(':'), packageHash: 'f'.repeat(64) }],
        [4, { actorId: ['user', '1'].join(':'), packageHash: hashOf(uncertain) }],
    ]);

    const { deps, dispatched, missedEvents } = createHarness({
        now,
        candidates: [
            { task: inWindow, dueAt: new Date(now.getTime() - 60_000) },
            { task: missed, dueAt: new Date(now.getTime() - 30 * 60_000) },
            { task: tampered, dueAt: new Date(now.getTime() - 60_000) },
            { task: uncertain, dueAt: new Date(now.getTime() - 60_000) },
        ],
        approvals,
        attempts: [{ id: 9, project_id: 1, content_item_id: 4, status: 'uncertain', failure_stage: 'after_submit' }],
    });

    const summary = await runDueSlotSchedulerSweep(deps);
    assert.deepEqual(summary, {
        inspected: 4,
        published: 1,
        blocked: 1,
        missedWindow: 1,
        skipped: 0,
        uncertain: 1,
    });
    assert.deepEqual(dispatched, [1]);
    assert.equal(missedEvents.length, 1);
    assert.equal(missedEvents[0].content_item_id, 2);
    assert.equal(missedEvents[0].command, MISSED_WINDOW_COMMAND);

    // Second sweep does not duplicate the missed-window event
    await runDueSlotSchedulerSweep(deps);
    assert.equal(missedEvents.length, 1);
    assert.ok(UNIFIED_APPROVE_COMMAND);
});
