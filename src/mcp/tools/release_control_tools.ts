import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerLinkedIn1086Tools } from './linkedin1086_tools';
import { registerLinkedIn1128Rev3Tools } from './linkedin1128_rev3_tools';
import { registerLinkedIn1128SubmissionTools } from './linkedin1128_submission_tools';
import { registerThreads1114Tools } from './threads1114_tools';
import { registerGenericThreadsReleaseTool } from './threads_generic_release_tool';
import { registerVkConnectorTools } from './vk_connector_tools';
import { registerLinkedInTask1128IdentityTool } from './linkedin_task1128_identity_tool';
import { registerTomorrowPublicationTools } from './tomorrow_publication_tools';
import { z } from 'zod';
import ownerPublicationControlsService from '../../services/owner_publication_controls.service';
import { claimLinkedInBrowserPublication, releaseLinkedInBrowserTaskWithPrisma } from '../../services/linkedin_browser_owner_release.service';
import { releaseDzenTaskWithPrisma } from '../../services/dzen_owner_release.service';
import { asToolResult } from './common';
import { claimXBrowserPublication } from '../../services/x_browser_publication.service';
import { releasePendingThreadsTask } from '../../services/threads_pending_release.service';
import { claimVkBrowserPublication, releaseVkBrowserTaskWithPrisma } from '../../services/vk_browser_owner_release.service';
import {
    confirmVkBrowserSubmissionWithPrisma,
    markVkBrowserSubmissionUncertainWithPrisma,
    startVkBrowserSubmissionWithPrisma
} from '../../services/vk_browser_submission_control.service';
import {
    applyVkBrowserPreProviderRecoveryWithPrisma,
    previewVkBrowserPreProviderRecoveryWithPrisma
} from '../../services/vk_browser_pre_provider_recovery.service';
import {
    applyVkBrowserPreSubmitRecoveryWithPrisma,
    previewVkBrowserPreSubmitRecoveryWithPrisma
} from '../../services/vk_browser_pre_submit_recovery.service';

/**
 * Registers release publication execution and connector verification tools.
 *
 * @param server - Target MCP server instance.
 */
export function registerReleaseControlTools(server: McpServer): void {
    registerLinkedIn1086Tools(server);
    registerLinkedIn1128Rev3Tools(server);
    registerLinkedIn1128SubmissionTools(server);
    registerThreads1114Tools(server);
    registerGenericThreadsReleaseTool(server);
    registerVkConnectorTools(server);
    registerLinkedInTask1128IdentityTool(server);
    registerTomorrowPublicationTools(server);
    server.registerTool('ba_release_approved_vk_browser_task', {
        description: 'Project-owner audited release of one exact accepted VK feed, article, video, Story or Clip revision to the local browser-publisher queue. It never opens VK, uploads media, publishes, or records a publication fact.',
        inputSchema: {
            projectId: z.number().int().positive(), taskId: z.number().int().positive(), actorId: z.string(),
            expectedChannelId: z.number().int().positive(),
            expectedContentRevision: z.number().int().positive(),
            expectedAcceptedRevision: z.number().int().positive(),
            expectedBodySha256: z.string().regex(/^[a-f0-9]{64}$/),
            expectedTitleSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
            expectedSelectedAssetId: z.number().int().positive(),
            expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/),
            expectedScheduleAt: z.string().datetime({ offset: true }),
            expectedPlacement: z.enum(['feed', 'article_cover', 'video_cover', 'story', 'clip']).optional().default('feed'),
            expectedManifestChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            approvalReference: z.string().min(10), idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await releaseVkBrowserTaskWithPrisma(args)));

    server.registerTool('ba_claim_vk_browser_publication', {
        description: 'Publisher claim for one owner-released VK browser work item. Returns a short-lived lease; it does not contact VK.',
        inputSchema: {
            projectId: z.number().int().positive(), actorId: z.string(),
            workItemId: z.number().int().positive(), leaseSeconds: z.number().int().positive().optional(),
            idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await claimVkBrowserPublication(args)));

    server.registerTool('ba_start_vk_browser_submission', {
        description: 'Durably starts one claimed VK browser delivery attempt immediately before any provider-side upload or submit. Existing attempts block retry.',
        inputSchema: {
            projectId: z.number().int().positive(), taskId: z.number().int().positive(),
            channelId: z.number().int().positive(), actorId: z.string(),
            workItemId: z.number().int().positive(), leaseToken: z.string().min(1),
            approvalReference: z.string().min(10), idempotencyKey: z.string().min(1),
            contentRevision: z.number().int().positive(),
            textSha256: z.string().regex(/^[a-f0-9]{64}$/),
            titleSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
            imageSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
            selectedAssetId: z.number().int().positive().nullable(),
            placement: z.enum(['feed', 'article_cover', 'video_cover', 'story', 'clip']).optional().default('feed')
        }
    }, async (args) => asToolResult(await startVkBrowserSubmissionWithPrisma(args)));

    server.registerTool('ba_confirm_vk_browser_submission', {
        description: 'Confirms a started VK browser attempt only from an exact provider permalink/object readback, then records the canonical publication fact.',
        inputSchema: {
            projectId: z.number().int().positive(), taskId: z.number().int().positive(),
            channelId: z.number().int().positive(), actorId: z.string(),
            workItemId: z.number().int().positive(), leaseToken: z.string().min(1),
            approvalReference: z.string().min(10), idempotencyKey: z.string().min(1),
            contentRevision: z.number().int().positive(),
            textSha256: z.string().regex(/^[a-f0-9]{64}$/),
            titleSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
            imageSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
            selectedAssetId: z.number().int().positive().nullable(),
            placement: z.enum(['feed', 'article_cover', 'video_cover', 'story', 'clip']).optional().default('feed'),
            attemptId: z.number().int().positive(), publicUrl: z.string().url().nullable(),
            providerObjectId: z.string().regex(/^(?:-\d+_\d+|(?:video|article|story|clip)-\d+_\d+)$/),
            publishedAt: z.string().datetime({ offset: true }),
            evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
            providerKind: z.literal('short_video').optional(),
            providerTimestampSource: z.literal('provider').optional(),
            clipBaselineCapturedAt: z.string().datetime({ offset: true }).optional(),
            clipBaselineObjectIds: z.array(z.string().regex(/^clip-[1-9]\d*_[1-9]\d*$/)).max(200).optional(),
            clipSubmissionStartedAt: z.string().datetime({ offset: true }).optional(),
            readbackObservedAt: z.string().datetime({ offset: true }).optional(),
            clipMediaSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
            postBaselineCapturedAt: z.string().datetime({ offset: true }).optional(),
            postBaselineObjectIds: z.array(z.string().regex(/^-[1-9]\d*_[1-9]\d*$/)).max(100).optional(),
            postSubmissionStartedAt: z.string().datetime({ offset: true }).optional()
        }
    }, async (args) => asToolResult(await confirmVkBrowserSubmissionWithPrisma(args)));

    server.registerTool('ba_mark_vk_browser_submission_uncertain', {
        description: 'Freezes a started VK browser attempt when submit or readback is ambiguous. It records no publication fact and never authorizes retry.',
        inputSchema: {
            projectId: z.number().int().positive(), taskId: z.number().int().positive(), actorId: z.string(),
            workItemId: z.number().int().positive(), leaseToken: z.string().min(1),
            attemptId: z.number().int().positive(), reasonCode: z.string().min(1),
            idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await markVkBrowserSubmissionUncertainWithPrisma(args)));

    const vkPreProviderRecoveryGuards = {
        projectId: z.number().int().positive(), taskId: z.number().int().positive(), actorId: z.string(),
        expectedChannelId: z.number().int().positive(),
        expectedContentRevision: z.number().int().positive(),
        expectedAcceptedRevision: z.number().int().positive(),
        expectedBodySha256: z.string().regex(/^[a-f0-9]{64}$/),
        expectedSelectedAssetId: z.number().int().positive(),
        expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/),
        expectedWorkItemId: z.number().int().positive(),
        expectedFailureCode: z.string().min(1)
    };
    server.registerTool('ba_preview_vk_browser_pre_provider_recovery', {
        description: 'Owner-only read-only preview for rearming one VK browser attempt proven to have stopped before provider upload. Returns an exact hash-bound diff and never contacts VK.',
        inputSchema: vkPreProviderRecoveryGuards
    }, async (args) => asToolResult(await previewVkBrowserPreProviderRecoveryWithPrisma(args)));

    server.registerTool('ba_apply_vk_browser_pre_provider_recovery', {
        description: 'Owner-only audited apply for an exact previewed VK pre-provider abort. It preserves content and facts, closes the failed attempt, and returns the same work item to available without contacting VK.',
        inputSchema: {
            ...vkPreProviderRecoveryGuards,
            expectedAttemptId: z.number().int().positive(),
            previewToken: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            reason: z.string().min(20),
            idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await applyVkBrowserPreProviderRecoveryWithPrisma(args)));

    const vkPreSubmitRecoveryGuards = {
        ...vkPreProviderRecoveryGuards,
        expectedFailureCode: z.literal('[VK_BROWSER_READBACK_UNCONFIRMED]'),
        evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
        absenceObservedAt: z.string().datetime({ offset: true }),
        expectedLatestProviderObjectId: z.string().regex(/^-\d+_\d+$/)
    };
    server.registerTool('ba_preview_vk_browser_pre_submit_recovery', {
        description: 'Owner-only read-only preview for the exact VK task 1019 incident where the approved image uploaded but the final submit control was not invoked. Requires screenshot evidence and a recent exact public-absence observation; never contacts VK.',
        inputSchema: vkPreSubmitRecoveryGuards
    }, async (args) => asToolResult(await previewVkBrowserPreSubmitRecoveryWithPrisma(args)));
    server.registerTool('ba_apply_vk_browser_pre_submit_recovery', {
        description: 'Owner-only audited apply for an exact previewed VK pre-submit abort. Preserves content and facts, records provider upload without final submit, and rearms the same work item without contacting VK.',
        inputSchema: {
            ...vkPreSubmitRecoveryGuards,
            expectedAttemptId: z.number().int().positive(),
            previewToken: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            reason: z.string().min(20),
            idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await applyVkBrowserPreSubmitRecoveryWithPrisma(args)));

    server.registerTool('ba_release_pending_threads_task', {
        description: 'Owner-only audited release of the fixed accepted rev1 packages for Threads tasks 1021 and 1026. Verifies provider identity and history guards; does not publish.',
        inputSchema: {
            projectId: z.literal(10), taskId: z.union([z.literal(1021), z.literal(1026)]),
            actorId: z.string(), approvalReference: z.string().min(10), idempotencyKey: z.string().min(1)
        }
    }, async args => asToolResult(await releasePendingThreadsTask(args)));

    server.registerTool('ba_claim_x_browser_publication', {
        description: 'Publisher claim for an owner-released X browser publication work item.',
        inputSchema: {
            projectId: z.number().int().positive(), actorId: z.string(), workItemId: z.number().int().positive(),
            leaseSeconds: z.number().int().positive().optional(), idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await claimXBrowserPublication(args)));
    server.registerTool('ba_release_approved_dzen_task', {
        description: 'Project-owner audited release of one exact accepted Dzen package. Verifies manifest, revision, body, channel, visual decision, asset and schedule; never contacts Dzen or records a publication fact.',
        inputSchema: {
            projectId: z.number().int().positive(), taskId: z.number().int().positive(), actorId: z.string(),
            expectedChannelId: z.number().int().positive(),
            expectedContentRevision: z.number().int().positive(),
            expectedAcceptedRevision: z.number().int().positive(),
            expectedBodySha256: z.string().regex(/^[a-f0-9]{64}$/),
            expectedVisualState: z.enum(['NO_VISUAL_NEEDED', 'APPROVED']),
            expectedPlacement: z.string().min(1),
            expectedVisualDecisionVersion: z.number().int().positive(),
            expectedSelectedAssetId: z.number().int().positive().nullable(),
            expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
            expectedScheduleAt: z.string().datetime({ offset: true }),
            expectedPublishAt: z.string().datetime({ offset: true }),
            expectedManifestChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            approvalReference: z.string().min(10), idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await releaseDzenTaskWithPrisma(args)));

    server.registerTool('ba_release_approved_linkedin_browser_task', {
        description: 'Project-owner audited release of one exact accepted LinkedIn revision to the browser-publisher queue. Verifies manifest, body, asset, schedule, channel and absence of prior delivery; never contacts LinkedIn or records a publication fact.',
        inputSchema: {
            projectId: z.number().int().positive(), taskId: z.number().int().positive(), actorId: z.string(),
            expectedChannelId: z.number().int().positive(),
            expectedContentRevision: z.number().int().positive(),
            expectedAcceptedRevision: z.number().int().positive(),
            expectedBodySha256: z.string().regex(/^[a-f0-9]{64}$/),
            expectedSelectedAssetId: z.number().int().positive(),
            expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/),
            expectedScheduleAt: z.string().datetime({ offset: true }),
            expectedManifestChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            approvalReference: z.string().min(10), idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await releaseLinkedInBrowserTaskWithPrisma(args)));

    server.registerTool('ba_claim_linkedin_browser_publication', {
        description: 'Publisher claim for an existing owner-released LinkedIn browser publication work item. Refuses all other work kinds, channels and unreleased tasks.',
        inputSchema: {
            projectId: z.number().int().positive(), actorId: z.string(),
            workItemId: z.number().int().positive(), leaseSeconds: z.number().int().positive().optional(),
            idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await claimLinkedInBrowserPublication(args)));

    server.registerTool('ba_release_approved_telegram_task', {
        description: 'Project-owner audited release of one exact accepted Telegram feed or personal-profile Story task for a separate explicit send. Does not publish or enable scheduler discovery.',
        inputSchema: {
            projectId: z.number().int().positive(), actorId: z.string(),
            taskId: z.number().int().positive(), expectedChannelId: z.number().int().positive(),
            expectedContentRevision: z.number().int().positive(),
            expectedAcceptedRevision: z.number().int().positive(),
            expectedVisualMode: z.string(), expectedVisualState: z.string(),
            expectedPlacement: z.enum(['feed', 'story']).optional().default('feed'),
            expectedSelectedAssetId: z.number().int().positive().nullable(),
            expectedScheduleAt: z.string().datetime({ offset: true }),
            expectedBodySha256: z.string().regex(/^[a-f0-9]{64}$/),
            approvalReference: z.string().min(10), idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await ownerPublicationControlsService.releaseTelegramTask(args)));

    server.registerTool('ba_correct_owner_released_task_schedule', {
        description: 'Project-owner audited CAS correction for an unpublished owner-released Telegram task. Verifies the current manifest, revision, body, channel, visual and absence of provider attempts; supersedes the old release, changes only schedule_at/publish_at, and requires a fresh owner release. Never publishes.',
        inputSchema: {
            projectId: z.number().int().positive(), actorId: z.string(), taskId: z.number().int().positive(),
            expectedChannelId: z.number().int().positive(),
            expectedContentRevision: z.number().int().positive(), expectedAcceptedRevision: z.number().int().positive(),
            expectedSelectedAssetId: z.number().int().positive().nullable(),
            expectedVisualMode: z.string().min(1), expectedVisualState: z.string().min(1),
            expectedPlacement: z.enum(['feed', 'story']),
            expectedScheduleAt: z.string().datetime({ offset: true }), expectedPublishAt: z.string().datetime({ offset: true }),
            newScheduleAt: z.string().datetime({ offset: true }), newPublishAt: z.string().datetime({ offset: true }),
            expectedBodySha256: z.string().regex(/^[a-f0-9]{64}$/),
            expectedManifestChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            correctionReference: z.string().min(10), idempotencyKey: z.string().min(1)
        }
    }, async (args) => asToolResult(await ownerPublicationControlsService.correctOwnerReleasedTaskSchedule(args)));
}
