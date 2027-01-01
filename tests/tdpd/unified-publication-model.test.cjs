const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const {
    computePublicationPackageHash,
    UNIFIED_APPROVE_COMMAND,
    UNIFIED_PUBLICATION_TOOLS,
} = require('../../src/services/unified_publication_contract.ts');
const {
    preparePublication,
    approvePublication,
    publishPublication,
    reconcilePublication,
} = require('../../src/services/unified_publication.service.ts');
const {
    registerUnifiedPublicationTools,
} = require('../../src/mcp/tools/unified_publication_tools.ts');

const ownerPrincipal = { userId: 7, actorId: 'user:7', profile: 'owner', projectId: 10 };
const mediaDigest = 'a'.repeat(64);

function makeTask(overrides = {}) {
    return {
        id: 1264,
        project_id: 10,
        channel_id: 117,
        status: 'ready_for_execution',
        handoff_state: 'ready',
        text_state: 'accepted',
        visual_state: 'APPROVED',
        visual_placement: 'clip',
        publication_mode: 'approval_required',
        draft_text: 'Clip caption text',
        published_link: null,
        channel: { id: 117, project_id: 10, name: 'VK Club', type: 'vk', is_active: true, config: { vk_id: '-240051152' } },
        selected_asset: {
            id: 250,
            status: 'approved',
            placement: 'clip',
            file_url: 'https://pub-bbd42a57d5fe40a79171c5915acfc7b7.r2.dev/clip.mp4',
            provenance: { planner_storage: { sha256: mediaDigest, mime_type: 'video/mp4', byte_size: 1024000 } },
        },
        publication_fact: null,
        ...overrides,
    };
}

function makeDeps(initialTask = makeTask(), options = {}) {
    const state = {
        task: { ...initialTask },
        memberRole: options.memberRole ?? 'owner',
        isDemo: options.isDemo ?? false,
        events: [],
        attempts: options.attempts ? [...options.attempts] : [],
        dispatchCalls: 0,
        adapterReady: options.adapterReady ?? true,
    };
    const deps = {
        async transaction(work) { return work(deps); },
        async getMember(projectId, userId) {
            if (projectId !== state.task.project_id || userId !== 7) return null;
            return { role: state.memberRole, isDemo: state.isDemo };
        },
        async getTask(projectId, taskId) {
            if (projectId !== state.task.project_id || taskId !== state.task.id) return null;
            return state.task;
        },
        async isAdapterReady() { return state.adapterReady; },
        async findApprovalEvent(projectId, taskId, idempotencyKey) {
            if (idempotencyKey) {
                return state.events.find(e => e.project_id === projectId && e.content_item_id === taskId && e.idempotency_key === idempotencyKey) || null;
            }
            const matching = state.events.filter(e => e.project_id === projectId && e.content_item_id === taskId && e.command === UNIFIED_APPROVE_COMMAND);
            return matching[matching.length - 1] || null;
        },
        async setOwnerReleased(projectId, taskId) {
            if (state.task.project_id === projectId && state.task.id === taskId) {
                state.task.publication_mode = 'owner_released';
                return 1;
            }
            return 0;
        },
        async recordEvent(event) { state.events.push(event); },
        async listAttempts(projectId, taskId) {
            return state.attempts.filter(a => a.project_id === projectId && a.content_item_id === taskId);
        },
        async dispatch(task, idempotencyKey) {
            state.dispatchCalls += 1;
            if (options.dispatchImpl) return options.dispatchImpl(task, idempotencyKey, state);
            const permalink = 'https://vk.com/clip-240051152_456239001';
            state.task.published_link = permalink;
            state.task.publication_fact = { id: 601, outcome: 'published', permalink, published_at: '2026-12-02T22:00:00.000Z' };
            return { outcome: 'published', permalink, factId: 601 };
        },
        async recordManualReconciliation(projectId, taskId, permalink) {
            state.task.published_link = permalink;
            state.task.publication_fact = { id: 602, outcome: 'published', permalink, published_at: '2026-12-02T22:05:00.000Z' };
            return state.task.publication_fact;
        },
    };
    return { deps, state };
}

test('packageHash is deterministic and depends only on channel, placement, text and mediaSha256', () => {
    const base = { projectId: 10, taskId: 1264, channelId: 117, placement: 'clip', text: 'Hello', mediaSha256: mediaDigest };
    const h1 = computePublicationPackageHash(base);
    const h2 = computePublicationPackageHash({ ...base });
    assert.equal(h1, h2);
    assert.match(h1, /^[a-f0-9]{64}$/);
    assert.notEqual(h1, computePublicationPackageHash({ ...base, text: 'Changed' }));
    assert.notEqual(h1, computePublicationPackageHash({ ...base, channelId: 118 }));
    assert.notEqual(h1, computePublicationPackageHash({ ...base, placement: 'feed' }));
    assert.notEqual(h1, computePublicationPackageHash({ ...base, mediaSha256: 'b'.repeat(64) }));
});

test('preparePublication returns packageHash, preview and adapter readiness without mutating state', async () => {
    const { deps, state } = makeDeps();
    const res = await preparePublication({ projectId: 10, taskId: 1264 }, ownerPrincipal, deps);
    assert.match(res.packageHash, /^[a-f0-9]{64}$/);
    assert.equal(res.adapterReady, true);
    assert.deepEqual(res.blockers, []);
    assert.equal(res.approved, false);
    assert.equal(state.events.length, 0);
});

test('approvePublication enforces owner role and exact packageHash, and supports single-step publishNow', async () => {
    const { deps: nonOwnerDeps } = makeDeps(makeTask(), { memberRole: 'editor' });
    await assert.rejects(
        approvePublication({ projectId: 10, taskId: 1264, packageHash: '0'.repeat(64), idempotencyKey: 'k1' }, ownerPrincipal, nonOwnerDeps),
        /OWNER_REQUIRED/
    );

    const { deps, state } = makeDeps();
    const prep = await preparePublication({ projectId: 10, taskId: 1264 }, ownerPrincipal, deps);
    await assert.rejects(
        approvePublication({ projectId: 10, taskId: 1264, packageHash: '0'.repeat(64), idempotencyKey: 'k2' }, ownerPrincipal, deps),
        /PACKAGE_CHANGED/
    );

    const approved = await approvePublication(
        { projectId: 10, taskId: 1264, packageHash: prep.packageHash, publishNow: true, idempotencyKey: 'k3' },
        ownerPrincipal,
        deps
    );
    assert.equal(approved.approved, true);
    assert.equal(approved.published, true);
    assert.equal(approved.permalink, 'https://vk.com/clip-240051152_456239001');
    assert.equal(state.dispatchCalls, 1);

    // Idempotent replay never dispatches twice
    const replay = await publishPublication(
        { projectId: 10, taskId: 1264, packageHash: prep.packageHash, idempotencyKey: 'k3' },
        ownerPrincipal,
        deps
    );
    assert.equal(replay.outcome, 'already_published');
    assert.equal(state.dispatchCalls, 1);
});

test('publishPublication rejects mutated content after approval and separates FAILED_BEFORE_SUBMIT vs UNCERTAIN_AFTER_SUBMIT', async () => {
    const { deps, state } = makeDeps(makeTask(), {
        dispatchImpl: async () => ({ outcome: 'failed_before_submit', reason: 'RPD_BROWSER_LAUNCH', retryAllowed: true }),
    });
    const prep = await preparePublication({ projectId: 10, taskId: 1264 }, ownerPrincipal, deps);
    await approvePublication({ projectId: 10, taskId: 1264, packageHash: prep.packageHash, idempotencyKey: 'k-app' }, ownerPrincipal, deps);

    const failed = await publishPublication({ projectId: 10, taskId: 1264, packageHash: prep.packageHash, idempotencyKey: 'k-pub-1' }, ownerPrincipal, deps);
    assert.equal(failed.outcome, 'failed_before_submit');
    assert.equal(failed.retryAllowed, true);
    assert.equal(failed.reason, 'RPD_BROWSER_LAUNCH');

    // Mutating text invalidates approval
    state.task.draft_text = 'Tampered text';
    await assert.rejects(
        publishPublication({ projectId: 10, taskId: 1264, packageHash: prep.packageHash, idempotencyKey: 'k-pub-2' }, ownerPrincipal, deps),
        /PACKAGE_CHANGED/
    );
});

test('reconcilePublication distinguishes FAILED_BEFORE_SUBMIT from UNCERTAIN_AFTER_SUBMIT and supports owner confirmation', async () => {
    const { deps } = makeDeps(makeTask(), {
        attempts: [{ id: 1, project_id: 10, content_item_id: 1264, status: 'uncertain', failure_stage: 'after_submit' }],
    });
    const inspected = await reconcilePublication({ projectId: 10, taskId: 1264 }, ownerPrincipal, deps);
    assert.equal(inspected.state, 'UNCERTAIN_AFTER_SUBMIT');
    assert.equal(inspected.retryAllowed, false);

    const confirmed = await reconcilePublication(
        { projectId: 10, taskId: 1264, confirmedPermalink: 'https://vk.com/clip-240051152_456239009' },
        ownerPrincipal,
        deps
    );
    assert.equal(confirmed.state, 'RECONCILED_PUBLISHED');
    assert.equal(confirmed.permalink, 'https://vk.com/clip-240051152_456239009');
});

test('reconcilePublication with confirmedAbsent clears uncertain remote attempt and records audit event', async () => {
    const { deps, state } = makeDeps(makeTask());
    let remoteCalled = 0;
    deps.reconcileRemoteAbsent = async (task) => {
        remoteCalled += 1;
        assert.equal(task.id, 1264);
        return { resolved: true, previousState: 'uncertain' };
    };
    const res = await reconcilePublication({ projectId: 10, taskId: 1264, confirmedAbsent: true }, ownerPrincipal, deps);
    assert.equal(res.state, 'RECONCILED_ABSENT');
    assert.equal(res.retryAllowed, true);
    assert.equal(res.remoteResolved, true);
    assert.equal(remoteCalled, 1);
    assert.equal(state.events.length, 1);
});

test('registerUnifiedPublicationTools registers exactly the 4 unified tools', () => {
    const names = [];
    registerUnifiedPublicationTools({
        registerTool(name) { names.push(name); },
    }, ownerPrincipal);
    assert.deepEqual(names.sort(), [...UNIFIED_PUBLICATION_TOOLS].sort());
});

test('Owner Dzen continuation requires explicit blank-draft acknowledgement and cannot target VK',async()=>{const {reconcilePublicationInput}=require('../../src/services/unified_publication_contract.ts');assert.equal(reconcilePublicationInput.safeParse({projectId:10,taskId:1264,continuePreSubmit:true}).success,false);assert.equal(reconcilePublicationInput.safeParse({projectId:10,taskId:1264,continuePreSubmit:true,acceptPossibleBlankDraft:true,confirmedAbsent:true}).success,false);const f=makeDeps();await assert.rejects(reconcilePublication({projectId:10,taskId:1264,continuePreSubmit:true,acceptPossibleBlankDraft:true},ownerPrincipal,f.deps),/DZEN_CONTINUATION_SCOPE_REQUIRED/);});
test('Explicit Dzen continuation reaches only registered Dzen recovery with canonical Owner',async()=>{const f=makeDeps(makeTask({channel:{id:116,type:'dzen',config:{}}}));let seen;f.deps.reconcileDzenRemote=async(task,actorId,continuation)=>{seen={actorId,continuation};return{state:'VERIFICATION_REQUIRED',outcome:'uncertain_after_submit',retryAllowed:false};};await reconcilePublication({projectId:10,taskId:1264,continuePreSubmit:true,acceptPossibleBlankDraft:true},ownerPrincipal,f.deps);assert.deepEqual(seen,{actorId:'user:7',continuation:true});f.state.memberRole='editor';await assert.rejects(reconcilePublication({projectId:10,taskId:1264,continuePreSubmit:true,acceptPossibleBlankDraft:true},ownerPrincipal,f.deps),/OWNER/);});
