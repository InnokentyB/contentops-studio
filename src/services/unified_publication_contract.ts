import { createHash } from 'node:crypto';
import { z } from 'zod';

const positiveId = z.number().int().positive().safe();
const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);
const safeHttpsUrl = z.string().url().refine((raw) => {
    try {
        const u = new URL(raw);
        return u.protocol === 'https:' && !u.username && !u.password;
    } catch {
        return false;
    }
}, 'HTTPS URL required');

export const UNIFIED_APPROVE_COMMAND = 'ba_approve_publication';

/** Match existing approval hashes even when the catalog lists another placement first. */
export function resolvePublicationPlacement(placement: string | null): string {
    return placement || 'feed';
}

export const UNIFIED_PUBLICATION_TOOLS = [
    'ba_prepare_publication',
    'ba_approve_publication',
    'ba_publish_publication',
    'ba_reconcile_publication',
] as const;

export const preparePublicationInput = z.object({
    projectId: positiveId,
    taskId: positiveId,
}).strict();

export const approvePublicationInput = z.object({
    projectId: positiveId,
    taskId: positiveId,
    packageHash: sha256Hex,
    publishNow: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(1).max(200),
}).strict();

export const publishPublicationInput = z.object({
    projectId: positiveId,
    taskId: positiveId,
    packageHash: sha256Hex,
    idempotencyKey: z.string().trim().min(1).max(200),
}).strict();

export const reconcilePublicationInput = z.object({
    continuePreSubmit: z.boolean().optional(),
    acceptPossibleBlankDraft: z.boolean().optional(),
    projectId: positiveId,
    taskId: positiveId,
    attemptId: positiveId.optional(),
    confirmedPermalink: safeHttpsUrl.optional(),
    confirmedAbsent: z.boolean().optional(),
    verifyExisting: z.boolean().optional(),
    traceId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).strict().refine((v) => !(v.confirmedPermalink && v.confirmedAbsent), 'Provide either confirmedPermalink or confirmedAbsent, not both')
    .refine(v=>!v.verifyExisting||(Boolean(v.traceId)&&!v.confirmedAbsent),'Verification requires the original trace and cannot reset absence')
    .refine(v=>v.verifyExisting||v.traceId===undefined,'Trace requires verification')
    .refine(v=>!v.continuePreSubmit||v.acceptPossibleBlankDraft===true,'Continuation requires explicit possible-blank-draft acknowledgement')
    .refine(v=>!v.acceptPossibleBlankDraft||v.continuePreSubmit===true,'Blank-draft acknowledgement requires explicit continuation')
    .refine(v=>!v.continuePreSubmit||(!v.confirmedAbsent&&!v.confirmedPermalink&&!v.verifyExisting&&!v.traceId&&!v.attemptId),'Continuation uses only the canonical original Dzen attempt');

export interface PublicationPackageIdentity {
    projectId: number;
    taskId: number;
    channelId: number;
    placement: string;
    text: string;
    mediaSha256: string | null;
}

/** Deterministic content-only digest; independent of workspace manifest or schedule drift. */
export function computePublicationPackageHash(input: PublicationPackageIdentity): string {
    const canonical = JSON.stringify({
        channelId: input.channelId,
        mediaSha256: input.mediaSha256 ?? null,
        placement: input.placement.trim().toLowerCase(),
        projectId: input.projectId,
        taskId: input.taskId,
        text: input.text.trim(),
    });
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function extractAssetSha256(provenance: unknown): string | null {
    const parsed = z.object({
        planner_storage: z.object({ sha256: sha256Hex }).optional(),
    }).safeParse(provenance);
    return parsed.success ? (parsed.data.planner_storage?.sha256 ?? null) : null;
}
