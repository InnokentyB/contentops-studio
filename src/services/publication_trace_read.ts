import { z } from 'zod';
import type { RemotePrincipal } from '../mcp/remote-auth';
import { boundaryEventSchema, boundedRemoteJson, PUBLICATION_TRACE_COMMAND } from './publication_trace';
import { traceEventSchema } from './publication_trace_contract';
import { resolveVkRemoteDeliveryConfig, extractNormalizedVkAccountId, type VkRemoteDeliveryConfig } from './vk_remote_delivery.client';
export const publicationTraceInput = z.object({ projectId: z.number().int().positive().safe(), taskId: z.number().int().positive().safe(), traceId: z.string().regex(/^[a-f0-9]{32}$/).optional() }).strict();
const remoteSchema = z.object({ protocol: z.literal('planner-delivery-trace/1'), projectId: z.number().int().positive(), provider: z.literal('vk'), taskId: z.number().int().positive(), traceId: z.string().regex(/^[a-f0-9]{32}$/), events: z.array(traceEventSchema).min(1).max(96) }).strict();
/** Read a bounded retained executor trace only. No native session or delivery operation. */
export async function fetchPublicationTrace(config: VkRemoteDeliveryConfig, taskId: number, traceId: string, fetchImpl: typeof fetch = fetch): Promise<Record<string, unknown>> {
    const endpoint = new URL(config.endpoint), original = endpoint.pathname;
    endpoint.pathname = endpoint.pathname.replace(/\/deliver\/?$/, '/delivery-trace');
    endpoint.search = '';
    endpoint.hash = '';
    if (endpoint.pathname === original)
        return { status: 'UNAVAILABLE', code: 'TRACE_ENDPOINT_UNSUPPORTED' };
    endpoint.searchParams.set('taskId', String(taskId));
    endpoint.searchParams.set('traceId', traceId);
    try {
        const r = await fetchImpl(endpoint, { method: 'GET', headers: { authorization: `Bearer ${config.bearerToken}` }, redirect: 'error', signal: AbortSignal.timeout(5000) });
        if (!r.ok) {
            await r.body?.cancel();
            return { status: 'UNAVAILABLE', code: 'TRACE_HTTP_STATUS', httpStatus: r.status };
        }
        const parsed = remoteSchema.safeParse(await boundedRemoteJson(r));
        if (!parsed.success)
            return { status: 'UNAVAILABLE', code: 'TRACE_REPORT_INVALID' };
        const v = parsed.data;
        if (v.projectId !== config.projectId || v.taskId !== taskId || v.traceId !== traceId || v.events.some(e => e.projectId !== config.projectId || e.taskId !== taskId || e.traceId !== traceId || e.provider !== 'vk'))
            return { status: 'UNAVAILABLE', code: 'TRACE_SCOPE_MISMATCH' };
        return { status: 'RECORDED', ...v };
    }
    catch {
        return { status: 'UNAVAILABLE', code: 'TRACE_READ_FAILED' };
    }
}
/** Current authenticated owner and exact tenant-owned channel, never a caller URL or token. */
export async function getPublicationTrace(input: unknown, principal: Readonly<RemotePrincipal> | null | undefined): Promise<Record<string, unknown>> {
    const args = publicationTraceInput.parse(input);
    const [{ default: db }, { mediaUploadOwner }] = await Promise.all([import('../db'), import('./media_upload_repository')]);
    const config = resolveVkRemoteDeliveryConfig();
    if (!config || config.projectId !== args.projectId)
        throw Error('[PUBLICATION_TRACE_SCOPE_MISMATCH]');
    const verification = await db.$transaction(async (tx) => {
        await mediaUploadOwner(tx, args.projectId, principal);
        const task = await tx.contentItem.findFirst({ where: { id: args.taskId, project_id: args.projectId }, select: { status: true, publication_fact: { select: { id: true, outcome: true } }, channel: { select: { type: true, is_active: true, project_id: true, config: true } } } });
        const channel = task?.channel, checked = z.record(z.string(), z.unknown()).safeParse(channel?.config);
        if (!task || !channel || channel.project_id !== args.projectId || channel.type !== 'vk' || !channel.is_active || !checked.success || extractNormalizedVkAccountId(checked.data) !== config.accountId)
            throw Error('[PUBLICATION_TRACE_SCOPE_MISMATCH]');
        return { taskStatus: task.status, canonicalFactId: task.publication_fact?.id ?? null, canonicalPublicationConfirmed: task.publication_fact?.outcome === 'published' };
    });
    const rows = await db.workflowEvent.findMany({ where: { project_id: args.projectId, content_item_id: args.taskId, command: PUBLICATION_TRACE_COMMAND }, select: { after_state: true }, orderBy: { id: 'desc' }, take: 96 });
    const events = rows.flatMap(row => { const parsed = boundaryEventSchema.safeParse(row.after_state); return parsed.success && parsed.data.projectId === args.projectId && parsed.data.taskId === args.taskId ? [parsed.data] : []; });
    const traceId = args.traceId ?? events[0]?.traceId;
    if (!traceId)
        return { projectId: args.projectId, taskId: args.taskId, status: 'NOT_RECORDED', verification, nativeProviderCalled: false, mutatesState: false, publicationAuthorized: false, action: 'Old missing telemetry is not proof of absence. Reconcile the original attempt; do not resend.' };
    const plannerEvents = events.filter(e => e.traceId === traceId).reverse();
    if (!plannerEvents.length)
        throw Error('[PUBLICATION_TRACE_SCOPE_MISMATCH]');
    const executor = await fetchPublicationTrace(config, args.taskId, traceId);
    return { projectId: args.projectId, taskId: args.taskId, traceId, plannerEvents, executor, verification, nativeProviderCalled: false, mutatesState: false, publicationAuthorized: false };
}
