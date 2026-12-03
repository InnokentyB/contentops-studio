import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { deliveryTraceId, traceEventSchema, type DeliveryDiagnostic } from './publication_trace_contract';
export { deliveryTraceId, traceEventSchema };
export type { DeliveryDiagnostic };
export const boundaryEventSchema = z.object({ version: z.literal(1), traceId: z.string().regex(/^[a-f0-9]{32}$/), projectId: z.number().int().positive(), taskId: z.number().int().positive(), at: z.iso.datetime(), event: z.enum(['remote_request', 'remote_response', 'remote_transport_failed', 'remote_response_invalid', 'receipt_verified', 'receipt_invalid', 'trace_storage_failed']), elapsedMs: z.number().finite().nonnegative(), httpStatus: z.number().int().min(100).max(599).optional(), failureCode: z.enum(['REMOTE_TIMEOUT', 'REMOTE_CANCELLED', 'REMOTE_NETWORK', 'REMOTE_INVALID_RESPONSE', 'REMOTE_INVALID_RECEIPT', 'TRACE_STORAGE_UNAVAILABLE']).optional(), diagnostic: traceEventSchema.optional() }).strict();
export type PublicationBoundaryEvent = z.infer<typeof boundaryEventSchema>;
export const PUBLICATION_TRACE_COMMAND = 'publication_delivery_trace';
/** Generic audit writer identity, not an owner or publication authority. */
export const PUBLICATION_TRACE_SYSTEM_ACTOR = 'system:publication_trace';
/** Carries only an already-normalized diagnostic. Raw provider errors/bodies are never retained. */
export class RemotePublicationError extends Error {
    constructor(message: string, readonly traceId: string, readonly diagnostic?: DeliveryDiagnostic, readonly boundary?: PublicationBoundaryEvent) { super(message); this.name = 'RemotePublicationError'; }
}
export async function persistPublicationTrace(db: Pick<Prisma.TransactionClient, 'workflowEvent'|'contentItem'>, event: PublicationBoundaryEvent): Promise<void> {
    const value = boundaryEventSchema.parse(event);
    if(!await db.contentItem.findFirst({where:{id:value.taskId,project_id:value.projectId},select:{id:true}}))throw Error('[PUBLICATION_TRACE_SCOPE_MISMATCH]');
    await db.workflowEvent.create({ data: { project_id: value.projectId, content_item_id: value.taskId, actor_id: PUBLICATION_TRACE_SYSTEM_ACTOR, command: PUBLICATION_TRACE_COMMAND, idempotency_key: `${value.traceId}:${value.event}`, after_state: value as Prisma.InputJsonValue } });
}
/** Size-bound response consumption, including malformed JSON, without reflecting provider content. */
export async function boundedRemoteJson(response: Response, limit = 65536): Promise<unknown> {
    if (!response.body)
        throw Error('REMOTE_RESPONSE_INVALID');
    const reader = response.body.getReader(), parts: Uint8Array[] = [];
    let size = 0;
    try {
        while (true) {
            const p = await reader.read();
            if (p.done)
                break;
            size += p.value.byteLength;
            if (size > limit)
                throw Error('REMOTE_RESPONSE_INVALID');
            parts.push(p.value);
        }
        return JSON.parse(Buffer.concat(parts).toString('utf8'));
    }
    finally {
        try {
            await reader.cancel();
        }
        finally {
            reader.releaseLock();
        }
    }
}
/** Preserve safe telemetry when a legacy facade wraps a remote error with its canonical code. */
export function wrapPublicationTraceError(message: string, error: unknown): Error {
    return error instanceof RemotePublicationError ? new RemotePublicationError(message, error.traceId, error.diagnostic, error.boundary) : new Error(message);
}
export function safePublicationTraceDetails(error: unknown): {
    traceId?: string;
    delivery_diagnostic?: DeliveryDiagnostic;
    transport_event?: PublicationBoundaryEvent;
} {
    if (!(error instanceof RemotePublicationError) || !/^[a-f0-9]{32}$/.test(error.traceId))
        return {};
    const parsed = traceEventSchema.safeParse(error.diagnostic), boundary = boundaryEventSchema.safeParse(error.boundary);
    return { traceId: error.traceId, ...(boundary.success && boundary.data.traceId === error.traceId ? { transport_event: boundary.data } : {}), ...(parsed.success && parsed.data.traceId === error.traceId ? { delivery_diagnostic: parsed.data } : {}) };
}
