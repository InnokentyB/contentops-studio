import {
    publicationPlacementAssetContract,
    publicationPlacementManualChecklistNotes
} from './publication_placement_contract';

export function planPublicationPlacementRepair(input: {
    contentItemId: number;
    contentRevision: number;
    acceptedRevision: number | null;
    currentChannelId: number | null;
    targetChannelId: number;
    currentPlacement: string | null;
    targetPlacement: string;
    replacementKeySuffix?: string;
}) {
    if (input.acceptedRevision !== input.contentRevision) {
        throw new Error('[CURRENT_REVISION_NOT_ACCEPTED] Placement repair requires the current accepted revision');
    }
    return {
        contentRevision: input.contentRevision,
        acceptedRevision: input.acceptedRevision,
        channelId: input.targetChannelId,
        placement: input.targetPlacement,
        artDirectionState: 'available',
        inputContextVersion: input.contentRevision,
        dedupeKey: [
            `art-direction:${input.contentItemId}:${input.contentRevision}:${input.targetPlacement}`,
            input.replacementKeySuffix
        ].filter(Boolean).join(':'),
        note: `Assess visual fit for revision ${input.contentRevision}, placement ${input.targetPlacement}`
    };
}

export function isPublicationPlacementMismatchEvidence(input: {
    workItemState: string;
    workItemReasonCode?: string | null;
    workItemRevision: number;
    expectedRevision: number;
    expectedPlacement: string;
    decision?: {
        decision: string;
        placement: string;
        source_content_revision: number;
    } | null;
}) {
    if (input.workItemRevision !== input.expectedRevision) return false;
    if (input.workItemState === 'blocked' && [
        'channel_placement_mismatch',
        'visual_placement_mismatch',
        'missing_medium_channel_article_cover_contract',
        'missing_feed_asset_contract'
    ].includes(String(input.workItemReasonCode || ''))) return true;
    return input.workItemState === 'completed'
        && input.decision?.decision === 'BLOCKED'
        && input.decision.placement === input.expectedPlacement
        && input.decision.source_content_revision === input.expectedRevision;
}

/** A completed decision may be immutable but invalid for the task's current
 * canonical placement. Owner recovery must supersede it with a new work item. */
export function isCompletedArtDecisionPlacementMismatchEvidence(input: {
    workItemState: string;
    workItemRevision: number;
    expectedRevision: number;
    currentChannelId: number | null;
    targetChannelId: number;
    currentPlacement: string | null;
    targetPlacement: string;
    taskStatus: string;
    visualState: string;
    handoffState: string;
    selectedAssetId: number | null;
    decision?: {
        id: number; decision: string; status: string; channel: string;
        placement: string; source_content_revision: number;
    } | null;
}) {
    return input.workItemState === 'completed'
        && input.workItemRevision === input.expectedRevision
        && input.currentChannelId === input.targetChannelId
        && input.currentPlacement === input.targetPlacement
        && ['approved', 'ready_for_execution'].includes(input.taskStatus)
        && ['NO_VISUAL_NEEDED', 'APPROVED', 'BRIEFED'].includes(input.visualState)
        && ['ready', 'blocked'].includes(input.handoffState)
        && input.selectedAssetId === null
        && input.decision?.status === 'active'
        && input.decision.source_content_revision === input.expectedRevision
        && input.decision.placement !== input.targetPlacement;
}

/** One immutable pre-contract Dzen decision recorded its requested feed placement,
 * while the task still carried the obsolete article_cover placement. */
export function isLegacyDzen958FeedMismatchEvidence(input: {
    projectId: number;
    taskId: number;
    workItemId: number;
    workItemState: string;
    workItemRevision: number;
    expectedRevision: number;
    currentChannelId: number | null;
    targetChannelId: number;
    currentPlacement: string | null;
    targetPlacement: string;
    targetChannelType: string;
    taskStatus: string;
    publicationMode: string | null;
    decision?: {
        id: number;
        decision: string;
        channel: string;
        status: string;
        placement: string;
        source_content_revision: number;
        reason: string;
    } | null;
}) {
    return input.projectId === 10
        && input.taskId === 958
        && input.workItemId === 926
        && input.workItemState === 'completed'
        && input.workItemRevision === 1
        && input.expectedRevision === 1
        && input.currentChannelId === 116
        && input.targetChannelId === 116
        && input.currentPlacement === 'article_cover'
        && input.targetPlacement === 'feed'
        && input.targetChannelType.trim().toLowerCase() === 'dzen'
        && input.taskStatus === 'approved'
        && input.publicationMode === 'approval_required'
        && input.decision?.id === 137
        && input.decision.decision === 'BLOCKED'
        && input.decision.channel === 'dzen'
        && input.decision.status === 'active'
        && input.decision.placement === 'feed'
        && input.decision.source_content_revision === 1
        && input.decision.reason === 'Accepted revision is ready, but Planner placement contract does not provide authoritative dimensions or safe area for Dzen feed. Do not generate or attach a visual until the placement contract is resolved.';
}

export function isLegacySiteBlogCoverMismatchEvidence(input: {
    workItemState: string;
    workItemRevision: number;
    expectedRevision: number;
    currentChannelId: number | null;
    targetChannelId: number;
    currentPlacement: string | null;
    targetPlacement: string;
    targetChannelType: string;
    taskStatus: string;
    visualState: string;
    handoffState: string;
    selectedAssetId: number | null;
    decision?: {
        decision: string;
        status: string;
        channel: string;
        placement: string;
        source_content_revision: number;
    } | null;
}) {
    return input.workItemState === 'completed'
        && input.workItemRevision === input.expectedRevision
        && input.currentChannelId === input.targetChannelId
        && input.currentPlacement === 'feed'
        && input.targetPlacement === 'article_cover'
        && input.targetChannelType === 'site'
        && input.taskStatus === 'approved'
        && input.visualState === 'BRIEFED'
        && input.handoffState === 'blocked'
        && input.selectedAssetId === null
        && input.decision?.decision === 'GENERATE'
        && input.decision.status === 'active'
        && input.decision.channel === 'site'
        && input.decision.placement === 'blog'
        && input.decision.source_content_revision === input.expectedRevision;
}

export function isLegacyArticleCoverAliasMismatchEvidence(input: {
    workItemState: string;
    workItemRevision: number;
    expectedRevision: number;
    currentChannelId: number | null;
    targetChannelId: number;
    currentPlacement: string | null;
    targetPlacement: string;
    targetChannelType: string;
    taskStatus: string;
    visualState: string;
    handoffState: string;
    selectedAssetId: number | null;
    decision?: {
        decision: string;
        status: string;
        channel: string;
        placement: string;
        source_content_revision: number;
    } | null;
}) {
    const channelType = input.targetChannelType.trim().toLowerCase();
    return input.workItemState === 'completed'
        && input.workItemRevision === input.expectedRevision
        && input.currentChannelId === input.targetChannelId
        && input.currentPlacement === 'article_cover'
        && input.targetPlacement === 'article_cover'
        && ['vc', 'habr'].includes(channelType)
        && input.taskStatus === 'approved'
        && input.visualState === 'BRIEFED'
        && input.handoffState === 'blocked'
        && input.selectedAssetId === null
        && input.decision?.decision === 'GENERATE'
        && input.decision.status === 'active'
        && input.decision.channel === channelType
        && input.decision.placement === 'article'
        && input.decision.source_content_revision === input.expectedRevision;
}

export function placementRepairProvenance(input: {
    blockedWorkItemId: number;
    blockedDecisionId: number | null;
    fromChannelId: number | null;
    fromPlacement: string | null;
    kind?: 'blocked_mismatch' | 'legacy_site_blog_cover' | 'legacy_article_cover_alias'
        | 'completed_decision_placement_mismatch';
}) {
    const superseded = {
        work_item_id: input.blockedWorkItemId,
        decision_id: input.blockedDecisionId,
        channel_id: input.fromChannelId,
        placement: input.fromPlacement,
        immutable: true
    };
    if (input.kind === 'legacy_site_blog_cover') {
        return { superseded_input: { ...superseded, reason: 'legacy_site_blog_cover_mismatch' } };
    }
    if (input.kind === 'legacy_article_cover_alias') {
        return { superseded_input: { ...superseded, reason: 'legacy_article_cover_alias_mismatch' } };
    }
    if (input.kind === 'completed_decision_placement_mismatch') {
        return { superseded_input: { ...superseded, reason: 'completed_decision_placement_mismatch' } };
    }
    return {
        superseded_blocker: superseded
    };
}

type CanonicalPublicationChannel = {
    id: number;
    name: string;
    type: string;
};

export function canonicalStoryActionType(channelType: string, placement: string) {
    return `${String(channelType || 'unknown').toLowerCase()}_${String(placement || 'feed').toLowerCase()}:publish`;
}

/**
 * Rebuilds denormalized routing metadata from the durable ContentItem channel
 * binding. Content, schedule, visual decisions and asset records are deliberately
 * outside this projection and cannot be changed by this helper.
 */
export function repairMaterializedPublicationProjection(input: {
    assets?: any;
    qualityReport?: any;
    metrics?: any;
    channel: CanonicalPublicationChannel;
    placement: string;
}) {
    const normalizedChannelType = String(input.channel.type || '').trim().toLowerCase();
    const isDzenArticle = ['dzen', 'zen', 'zen_article'].includes(normalizedChannelType)
        && input.placement === 'article_cover';
    const isDzenFeed = normalizedChannelType === 'dzen' && input.placement === 'feed';
    const isMediumArticle = normalizedChannelType === 'medium'
        && input.placement === 'article_cover';
    const assets = { ...(input.assets || {}) };
    const action = { ...(assets.action || {}) };
    const qualityReport = { ...(input.qualityReport || {}) };
    const handoffBundle = qualityReport.handoff_bundle
        ? { ...qualityReport.handoff_bundle }
        : null;
    const actionType = input.placement === 'story'
        ? canonicalStoryActionType(input.channel.type, input.placement)
        : isDzenArticle
            ? 'dzen_article:publish'
        : isDzenFeed
            ? 'dzen_feed:publish'
        : isMediumArticle
            ? 'medium:manual_content'
        : input.channel.type === 'vk' && input.placement === 'article_cover'
            ? 'vk_article:publish'
        : (action.action_type || handoffBundle?.task?.action_type || null);

    assets.account_ref = input.channel.name;
    assets.action = {
        ...action,
        account_ref: input.channel.name,
        channel: input.channel.type,
        action_type: actionType
    };

    if (handoffBundle) {
        const placementContract = publicationPlacementAssetContract(input.channel, input.placement);
        const currentChecklist = Array.isArray(handoffBundle.manual_checklist)
            ? [...handoffBundle.manual_checklist]
            : [];
        const repairedChecklist = currentChecklist.length > 0
            ? [`Post from account: ${input.channel.name}`, ...currentChecklist.slice(1)]
            : [`Post from account: ${input.channel.name}`];
        const notes = isMediumArticle
            ? [
                'Upload the approved image into the Medium article before opening the publish menu.',
                'Set the uploaded image as the featured image and keep its focal point inside the safe area.'
            ]
            : publicationPlacementManualChecklistNotes(placementContract);
        const manualChecklist = [
            repairedChecklist[0],
            ...notes.filter((note) => !repairedChecklist.includes(note)),
            ...repairedChecklist.slice(1)
        ];
        handoffBundle.account = {
            ...(handoffBundle.account || {}),
            ref: input.channel.name,
            details: {
                ...(handoffBundle.account?.details || {}),
                platform: input.channel.type
            }
        };
        handoffBundle.task = {
            ...(handoffBundle.task || {}),
            channel: input.channel.type,
            action_type: actionType,
            placement: input.placement
        };
        handoffBundle.mode = placementContract.transport.connector_authority === 'manual_only'
            ? 'manual'
            : handoffBundle.mode;
        handoffBundle.placement_contract = placementContract;
        handoffBundle.transport = placementContract.transport;
        handoffBundle.manual_checklist = manualChecklist;
        qualityReport.handoff_bundle = handoffBundle;
    }

    return {
        assets,
        qualityReport,
        metrics: {
            ...(input.metrics || {}),
            account_ref: input.channel.name
        }
    };
}
