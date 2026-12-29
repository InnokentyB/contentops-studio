import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePublication } from '../services/unified_publication.service';
import { productionUnifiedPublicationDeps } from '../services/unified_publication_prisma';
import { buildManualHandoffPack } from '../services/manual_handoff_pack';

function fixture(type: string, config: Record<string, unknown> = {}) {
    return {
        id: 1, project_id: 2, channel_id: 3, status: 'ready_for_execution',
        handoff_state: 'ready', text_state: 'accepted', visual_state: 'NO_VISUAL_NEEDED',
        visual_placement: null, publication_mode: 'owner_released', draft_text: 'Test title\n\nBody',
        published_link: null, selected_asset: null, publication_fact: null,
        channel: { id: 3, project_id: 2, name: 'Test', type, is_active: true, config },
    };
}

test('DEV.to manual override survives dispatch with an API key', async (t) => {
    const request = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ id: 1, url: 'https://dev.to/example/test' }));
    const deps = productionUnifiedPublicationDeps();
    const task = fixture('devto', { delivery_transport: 'manual_handoff', api_key: 'fixture' });
    assert.equal(await deps.isAdapterReady(2, task), false);
    const result = await deps.dispatch(task, 'manual');
    assert.equal(request.mock.callCount(), 0);
    assert.equal(result.outcome, 'blocked');
    assert.equal(result.reason, 'MANUAL_HANDOFF_REQUIRED');
    assert.equal(result.retryAllowed, false);
    const automatic = fixture('devto', { delivery_transport: 'api', api_key: 'fixture' });
    assert.equal((await deps.dispatch(automatic, 'api')).outcome, 'published');
    assert.equal(request.mock.callCount(), 1);
});

test('handoff and approval share placement and package hash even on article-first platforms', async () => {
    for (const placement of [null, 'article_cover']) {
        const task = { ...fixture('custom_manual'), visual_placement: placement };
        const prepared = await preparePublication({ projectId: 2, taskId: 1 }, { userId: 1, actorId: 'user:1' }, {
            ...productionUnifiedPublicationDeps(), getTask: async () => task, findApprovalEvent: async () => null,
        });
        const pack = buildManualHandoffPack(task);
        assert.equal(prepared.placement, placement ?? 'feed');
        assert.equal(pack.packageHash, prepared.packageHash);
        assert.equal(pack.placement, prepared.placement);
        assert.deepEqual(prepared.handoffPack, pack);
    }
});
