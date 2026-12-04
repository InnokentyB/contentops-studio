const test = require('node:test'), assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { deliverVkViaRemoteAdapter } = require('../../src/services/vk_remote_delivery.client.ts');
const env = { VK_DELIVERY_ENDPOINT: 'https://adapter.invalid/deliver', VK_DELIVERY_BEARER_TOKEN: 'CANARY_TOKEN', VK_DELIVERY_INSTALLATION_ID: 'fixture', VK_DELIVERY_PROJECT_ID: '71', VK_DELIVERY_ACCOUNT_ID: '-7654321' };
const args = { projectId: 71, taskId: 41, channel: { id: 82, config: { vk_id: '-7654321' } }, placement: 'clip', videoUrl: 'https://CANARY.invalid/private.mp4', text: 'CANARY_CAPTION', idempotencyKey: 'CANARY_KEY' };
test('Planner emits correlated redacted boundaries and preserves executor failure phase through typed error', async () => {
    const events = [];
    let trace;
    await assert.rejects(deliverVkViaRemoteAdapter(args, { env, onTrace: async (e) => events.push(e), fetchImpl: async (url, init) => {
            const packet = JSON.parse(init.body);
            trace = init.headers['x-publication-trace-id'];
            assert.match(trace, /^[a-f0-9]{32}$/);
            return Response.json({ state: 'verification_required', retryAllowed: false, diagnostic: { version: 1, traceId: trace, projectId: 71, taskId: 41, attemptId: 41, provider: 'vk', at: new Date().toISOString(), phase: 'processing_wait', event: 'completed', code: 'RPD_DEADLINE', elapsedMs: 165000, phaseElapsedMs: 120000, budgetMs: 165000, remainingMs: 0, mutationIntent: true, submitIntent: false, truncated: false, cleanupFailed: false } }, { status: 422 });
        } }), e => e.traceId === trace && e.diagnostic?.phase === 'processing_wait' && e.diagnostic?.code === 'RPD_DEADLINE');
    assert.ok(events.some(e => e.event === 'remote_request'));
    assert.ok(events.some(e => e.event === 'remote_response'));
    assert.ok(!JSON.stringify(events).includes('CANARY'));
});
test('Foreign or secret-bearing diagnostics are not trusted or echoed', async () => {
    const events = [];
    await assert.rejects(deliverVkViaRemoteAdapter(args, { env, onTrace: async (e) => events.push(e), fetchImpl: async () => Response.json({ state: 'CANARY_STATE', code: 'CANARY_CODE', diagnostic: { traceId: 'b'.repeat(32), projectId: 99, raw: 'CANARY_TOKEN' } }, { status: 500 }) }), e => !e.message.includes('CANARY') && !JSON.stringify(e).includes('CANARY'));
    assert.ok(!JSON.stringify(events).includes('CANARY'));
});
test('Oversize remote response is cancelled and stays uncertain without exposing its body', async () => {
    let cancelled = false;
    const events = [];
    let chunks = 0;
    const stream = new ReadableStream({ pull(c) {
            if (chunks++ < 10)
                c.enqueue(new Uint8Array(32768));
            else
                c.close();
        }, cancel() { cancelled = true; } });
    await assert.rejects(deliverVkViaRemoteAdapter(args, { env, onTrace: async (e) => events.push(e), fetchImpl: async () => new Response(stream) }));
    assert.equal(cancelled, true);
    assert.ok(events.some(e => e.event === 'remote_response_invalid'));
});
test('Trace read stays on registered origin, verifies exact scope and does not echo invalid remote content', async () => {
    const { fetchPublicationTrace } = require('../../src/services/publication_trace_read.ts');
    const config = { endpoint: env.VK_DELIVERY_ENDPOINT, bearerToken: env.VK_DELIVERY_BEARER_TOKEN, projectId: 71, accountId: '-7654321', installationId: 'fixture' };
    const result = await fetchPublicationTrace(config, 41, 'a'.repeat(32), async (url, init) => { assert.equal(url.origin, 'https://adapter.invalid'); assert.equal(url.pathname, '/delivery-trace'); assert.equal(url.searchParams.get('taskId'), '41'); assert.equal(init.method, 'GET'); assert.equal(init.body, undefined); assert.equal(init.redirect, 'error'); return Response.json({ protocol: 'planner-delivery-trace/1', projectId: 99, raw: 'CANARY_TOKEN' }); });
    assert.equal(result.status, 'UNAVAILABLE');
    assert.ok(!JSON.stringify(result).includes('CANARY'));
});
test('Actual MCP trace tool retains readonly annotations, role limits and safe failure serialization', async () => {
    const { registerPublicationTraceTool } = require('../../src/mcp/tools/publication_trace_tools.ts');
    const { isToolAllowedForProfile } = require('../../src/mcp/capabilities.ts');
    for (const role of ['owner', 'publisher'])
        assert.equal(isToolAllowedForProfile(role, 'ba_get_publication_trace'), true);
    for (const role of ['writer', 'editor', 'art_director', 'planner'])
        assert.equal(isToolAllowedForProfile(role, 'ba_get_publication_trace'), false);
    let execute;
    const principal = { userId: 7, actorId: 'user:7', profile: 'publisher', projectId: 71 };
    registerPublicationTraceTool({ registerTool(n, o, h) { assert.equal(n, 'ba_get_publication_trace'); assert.equal(o.annotations.readOnlyHint, true); execute = h; } }, principal, async (input, p) => { assert.equal(p, principal); throw Error('CANARY_TOKEN'); });
    const r = await execute({ projectId: 71, taskId: 41 });
    assert.equal(r.isError, true);
    assert.ok(!JSON.stringify(r).includes('CANARY'));
});
test('Legacy publication facade and real MCP error boundary preserve safe remote trace without changing retry denial', async () => {
    const { RemotePublicationError, wrapPublicationTraceError } = require('../../src/services/publication_trace.ts');
    const { publicationAdapterDiagnosticResult } = require('../../src/mcp/tools/publication_adapter_diagnostic_result.ts');
    const traceId = 'b'.repeat(32), diagnostic = { version: 1, traceId, projectId: 71, taskId: 41, attemptId: 41, provider: 'vk', at: new Date().toISOString(), phase: 'readback', event: 'completed', code: 'RPD_VK_CLIP_READBACK_MISSING', elapsedMs: 165000, phaseElapsedMs: 30000, budgetMs: 165000, remainingMs: 0, mutationIntent: true, submitIntent: true, truncated: false, cleanupFailed: false };
    const error = wrapPublicationTraceError('[VK_PUBLICATION_UNCERTAIN]', new RemotePublicationError('[VK_REMOTE_DELIVERY_FAILED]', traceId, diagnostic));
    const result = await publicationAdapterDiagnosticResult(async () => { throw error; }), body = JSON.parse(result.content[0].text);
    assert.equal(result.isError, true);
    assert.equal(body.traceId, traceId);
    assert.equal(body.delivery_diagnostic.phase, 'readback');
    assert.equal(body.retry_allowed, false);
    assert.equal(body.delivery_diagnostic.submitIntent, true);
    const forged = await publicationAdapterDiagnosticResult(async () => { throw new RemotePublicationError('[VK_PUBLICATION_UNCERTAIN]', 'CANARY_TOKEN', { raw: 'CANARY_COOKIE' }); });
    assert.ok(!JSON.stringify(forged).includes('CANARY'));
});
test('Transport timeout reaches the MCP-facing result as a closed transport cause, not a fabricated native phase', async () => {
    let failure;
    await assert.rejects(deliverVkViaRemoteAdapter(args, { env, onTrace: async () => { }, fetchImpl: async () => { throw new DOMException('CANARY_URL', 'TimeoutError'); } }), e => { failure = e; return e.boundary?.failureCode === 'REMOTE_TIMEOUT' && e.diagnostic === undefined; });
    const { safePublicationTraceDetails } = require('../../src/services/publication_trace.ts');
    const details = safePublicationTraceDetails(failure);
    assert.equal(details.transport_event.failureCode, 'REMOTE_TIMEOUT');
    assert.ok(!JSON.stringify(details).includes('CANARY'));
});
test('Planner trace-storage failure is redacted and blocks provider dispatch before network effects', async () => {
    let calls = 0;
    await assert.rejects(deliverVkViaRemoteAdapter(args, { env, onTrace: async () => { throw Error('CANARY_DATABASE_PASSWORD'); }, fetchImpl: async () => { calls++; return Response.json({}); } }), e => e.boundary?.failureCode === 'TRACE_STORAGE_UNAVAILABLE' && !e.message.includes('CANARY'));
    assert.equal(calls, 0);
});
test('Trace audit refuses a foreign task before writing an event',async()=>{
 const{persistPublicationTrace}=require('../../src/services/publication_trace.ts');let writes=0;const db={contentItem:{async findFirst({where}){assert.deepEqual(where,{id:41,project_id:71});return null;}},workflowEvent:{async create(){writes++;}}};
 await assert.rejects(persistPublicationTrace(db,{version:1,traceId:'a'.repeat(32),projectId:71,taskId:41,at:new Date().toISOString(),event:'remote_request',elapsedMs:0}),/PUBLICATION_TRACE_SCOPE_MISMATCH/);assert.equal(writes,0);
});
test('Closed native readback navigation/DOM causes survive the actual client envelope without raw errors',async()=>{
 for(const code of['RPD_VK_CLIP_READBACK_NAVIGATION_FAILED','RPD_VK_CLIP_READBACK_DOM_FAILED'])await assert.rejects(deliverVkViaRemoteAdapter(args,{env,fetchImpl:async(_url,init)=>Response.json({state:'verification_required',diagnostic:{version:1,traceId:init.headers['x-publication-trace-id'],projectId:71,taskId:41,attemptId:41,provider:'vk',at:new Date().toISOString(),phase:'readback',event:'completed',code,elapsedMs:72000,phaseElapsedMs:43000,budgetMs:165000,remainingMs:93000,mutationIntent:true,submitIntent:true,truncated:false,cleanupFailed:false}},{status:422})}),e=>e.diagnostic?.code===code&&!JSON.stringify(e).includes('CANARY'));
});
