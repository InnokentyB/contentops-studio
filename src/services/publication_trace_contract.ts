import { createHash } from 'node:crypto';
import { z } from 'zod';
type DeliveryBinding = Record<string, unknown>;
export const deliveryPhase = z.enum(['admission', 'adapter', 'media_download', 'browser_launch', 'session_check', 'inventory_before', 'composer_open', 'clip_menu', 'video_upload', 'image_upload', 'caption_wait', 'caption_fill', 'processing_wait', 'submit_control', 'submit_click', 'readback', 'mutation_intent', 'submit_intent', 'receipt_store', 'custody', 'cleanup', 'completed']);
export type DeliveryPhase = z.infer<typeof deliveryPhase>;
const codes = ['RPD_OK', 'RPD_OPERATION_FAILED', 'RPD_BROWSER_LAUNCH', 'RPD_DEADLINE', 'RPD_CANCELLED', 'RPD_RECOVERY', 'RPD_STORAGE', 'RPD_RECEIPT', 'RPD_RECEIPT_CONFLICT', 'RPD_CLEANUP_FAILED', 'RPD_LOGIN_REQUIRED', 'RPD_CHALLENGE_REQUIRED', 'RPD_VK_READBACK_MISSING', 'RPD_VK_CLIP_READBACK_MISSING', 'RPD_VK_CLIP_READBACK_NAVIGATION_FAILED', 'RPD_VK_CLIP_READBACK_DOM_FAILED', 'RPD_VK_VIDEO_REQUIRED', 'RPD_VK_TEXT', 'RPD_MEDIA_ORIGIN', 'RPD_MEDIA_SIZE', 'RPD_MEDIA_TYPE', 'RPD_MEDIA_FETCH', 'RPD_TRACE_OVERFLOW', 'RPD_TRACE_PHASE', 'RPD_TRACE_STORAGE', 'RPD_VK_PROCESSING_NOT_READY', 'RPD_UI_TIMEOUT', 'RPD_VIDEO_ORIGIN', 'RPD_VIDEO_FETCH', 'RPD_VIDEO_SIZE', 'RPD_VIDEO_TYPE', 'RPD_IMAGE_URL', 'RPD_IMAGE_FETCH', 'RPD_IMAGE_SIZE', 'RPD_DZEN_IDENTITY_UNCONFIRMED', 'RPD_DZEN_IMAGE_HASH_REQUIRED', 'RPD_DZEN_IMAGE_HASH_MISMATCH', 'RPD_DZEN_IMAGE_IDENTITY_UNCONFIRMED', 'RPD_DZEN_TITLE', 'RPD_DZEN_TEXT', 'RPD_DZEN_ACCOUNT_INVALID', 'RPD_TEMP_CLEANUP_FAILED', 'RPD_DZEN_VERIFICATION_PROTOCOL_REQUIRED', 'RPD_DZEN_WRITE_FENCE_VIOLATION', 'RPD_DZEN_SUBMIT_NOT_OBSERVED', 'RPD_DZEN_FORMAT_NOT_VERIFIED', 'RPD_DZEN_DRAFT_RETENTION_REQUIRED', 'RPD_DZEN_CREATE_AUTH_REQUIRED', 'RPD_DZEN_CREATE_FORBIDDEN', 'RPD_DZEN_CREATE_RATE_LIMITED', 'RPD_DZEN_CREATE_HTTP_FAILED', 'RPD_DZEN_EDITOR_NOT_OPENED', 'RPD_DZEN_EDITOR_AMBIGUOUS'] as const;
export const deliveryCode = z.enum(codes);
export function safeDeliveryCode(error: unknown): z.infer<typeof deliveryCode> {
    if (error instanceof Error && error.name === 'TimeoutError')
        return 'RPD_UI_TIMEOUT';
    if (error instanceof Error && error.name === 'AbortError')
        return 'RPD_CANCELLED';
    const message = error instanceof Error ? error.message : '';
    const code = deliveryCode.safeParse(message);
    if (code.success)
        return code.data;
    if (/sandboxing failed|launchPersistentContext|Executable doesn't exist|Target page, context or browser has been closed/i.test(message))
        return 'RPD_BROWSER_LAUNCH';
    return 'RPD_OPERATION_FAILED';
}
/** Hash arbitrary caller strings; only numeric tenant/task identity and closed labels reach telemetry. */
export function deliveryTraceId(binding: DeliveryBinding): string { return createHash('sha256').update(JSON.stringify(['projectId', 'provider', 'accountId', 'installationId', 'taskId', 'attemptId', 'jobId', 'workItemId', 'generation', 'revision', 'packageDigest', 'manifest', 'key'].map(key => binding[key as keyof DeliveryBinding]))).digest('hex').slice(0, 32); }
const millis = z.number().finite().nonnegative();
export const traceEventSchema = z.object({ version: z.literal(1), traceId: z.string().regex(/^[a-f0-9]{32}$/), projectId: z.number().int().positive(), taskId: z.number().int().positive(), attemptId: z.number().int().positive(), provider: z.enum(['vk', 'dzen']), at: z.iso.datetime(), phase: deliveryPhase, event: z.enum(['phase', 'phase_completed', 'failed', 'completed']), code: deliveryCode, elapsedMs: millis, phaseElapsedMs: millis, budgetMs: millis, remainingMs: millis, mutationIntent: z.boolean(), submitIntent: z.boolean(), truncated: z.boolean(), cleanupFailed: z.boolean(), telemetryFailed: z.boolean().default(false) }).strict();
export type DeliveryTraceEvent = z.infer<typeof traceEventSchema>;
export type DeliveryDiagnostic = DeliveryTraceEvent;
