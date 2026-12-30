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

/** Explicit Owner accounting request; no receipt or transport authority. */
export const ownerObservedAttestation = z.object({
    expectedAcceptedRevision: positiveId,
    expectedPackageHash: sha256Hex,
    expectedManifestChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    expectedFactSha256: z.null(),
    ownerConfirmationReference: z.string().trim().min(10).max(2048),
    idempotencyKey: z.string().trim().min(1).max(200),
}).strict().refine(v=>![v.ownerConfirmationReference,v.idempotencyKey].some(ref=>/(?:bearer\s|authorization|cookie\s*[:=]|access[_-]?token|token\s*=|https?:\/\/[^\s]+\?)/i.test(ref)), 'Unsafe reference');
export type OwnerObservedAttestation = z.infer<typeof ownerObservedAttestation>;

export const reconcilePublicationInput = z.object({
    projectId: positiveId,
    taskId: positiveId,
    attemptId: positiveId.optional(),
    confirmedPermalink: safeHttpsUrl.optional(),
    confirmedAbsent: z.boolean().optional(),
    verifyExisting: z.boolean().optional(),
    ownerAttestation: ownerObservedAttestation.optional(),
    traceId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).strict().refine((v) => !(v.confirmedPermalink && v.confirmedAbsent), 'Provide either confirmedPermalink or confirmedAbsent, not both')
    .refine(v=>!v.verifyExisting||(Boolean(v.traceId)&&!v.confirmedAbsent),'Verification requires the original trace and cannot reset absence')
    .refine(v=>v.verifyExisting||v.traceId===undefined,'Trace requires verification')
    .refine(v=>!v.ownerAttestation||(v.verifyExisting&&Boolean(v.confirmedPermalink)&&!v.confirmedAbsent),'Owner attestation requires native verification and exact URL');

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
