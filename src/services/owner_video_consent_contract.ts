import {z} from 'zod';
const id=z.number().int().positive().safe(),digest=z.string().regex(/^[a-f0-9]{64}$/);
export const OWNER_VIDEO_CONSENT_COMMAND='ba_approve_owner_video';
export const ownerVideoConsentInput=z.object({projectId:id,taskId:id,assetId:id,expectedUploadId:z.string().uuid(),expectedAssetVersion:id,
    expectedChannelId:id,expectedAcceptedRevision:id,expectedDecisionId:id,expectedDecisionVersion:id,
    expectedBodySha256:digest,expectedAssetSha256:digest,expectedFileUrlSha256:digest,
    expectedManifestChecksum:z.string().regex(/^sha256:[a-f0-9]{64}$/),
    ownerConfirmation:z.literal('approve_exact_video_and_caption'),approvalReference:z.string().trim().min(10).max(1000),
    idempotencyKey:z.string().trim().min(1).max(200)}).strict();
export type OwnerVideoConsentInput=z.infer<typeof ownerVideoConsentInput>;
