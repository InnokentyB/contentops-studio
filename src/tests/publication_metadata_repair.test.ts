import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isCompletedArtDecisionPlacementMismatchEvidence,
    isLegacyArticleCoverAliasMismatchEvidence,
    isLegacyDzen958FeedMismatchEvidence,
    isLegacySiteBlogCoverMismatchEvidence,
    isPublicationPlacementMismatchEvidence,
    placementRepairProvenance,
    planPublicationPlacementRepair,
    repairMaterializedPublicationProjection
} from '../services/publication_metadata_repair';

test('completed active art decision with the wrong placement can be recovered without rewriting it', () => {
    const evidence = {
        workItemState: 'completed', workItemRevision: 3, expectedRevision: 3,
        currentChannelId: 116, targetChannelId: 116,
        currentPlacement: 'article_cover', targetPlacement: 'article_cover',
        taskStatus: 'ready_for_execution', visualState: 'NO_VISUAL_NEEDED',
        handoffState: 'ready', selectedAssetId: null,
        decision: { id: 213, decision: 'NO_VISUAL_NEEDED', status: 'active', channel: 'dzen',
            placement: 'feed', source_content_revision: 3 }
    };
    assert.equal(isCompletedArtDecisionPlacementMismatchEvidence(evidence), true);
    assert.equal(isCompletedArtDecisionPlacementMismatchEvidence({ ...evidence,
        decision: { ...evidence.decision, placement: 'article_cover' } }), false);
    assert.equal(isCompletedArtDecisionPlacementMismatchEvidence({ ...evidence, selectedAssetId: 12 }), false);
});
import {
    assertCanonicalPublicationPlacement,
    publicationPlacementAssetContract
} from '../services/publication_placement_contract';

test('placement repair creates a new revision-bound art-direction input without changing content revision', () => {
    assert.deepEqual(planPublicationPlacementRepair({
        contentItemId: 726,
        contentRevision: 2,
        acceptedRevision: 2,
        currentChannelId: 139,
        targetChannelId: 113,
        currentPlacement: 'feed',
        targetPlacement: 'article_cover'
    }), {
        contentRevision: 2,
        acceptedRevision: 2,
        channelId: 113,
        placement: 'article_cover',
        artDirectionState: 'available',
        inputContextVersion: 2,
        dedupeKey: 'art-direction:726:2:article_cover',
        note: 'Assess visual fit for revision 2, placement article_cover'
    });
});

test('legacy site/blog cover decision is narrow evidence for a same-channel article-cover repair', () => {
    const evidence = {
        workItemState: 'completed', workItemRevision: 1, expectedRevision: 1,
        currentChannelId: 121, targetChannelId: 121,
        currentPlacement: 'feed', targetPlacement: 'article_cover', targetChannelType: 'site',
        taskStatus: 'approved', visualState: 'BRIEFED', handoffState: 'blocked', selectedAssetId: null,
        decision: { decision: 'GENERATE', status: 'active', channel: 'site',
            placement: 'blog', source_content_revision: 1 }
    };
    assert.equal(isLegacySiteBlogCoverMismatchEvidence(evidence), true);
    assert.equal(isLegacySiteBlogCoverMismatchEvidence({ ...evidence, targetChannelId: 122 }), false);
    assert.equal(isLegacySiteBlogCoverMismatchEvidence({ ...evidence, targetChannelType: 'habr' }), false);
    assert.equal(isLegacySiteBlogCoverMismatchEvidence({ ...evidence, decision: { ...evidence.decision, placement: 'feed' } }), false);
    assert.equal(isLegacySiteBlogCoverMismatchEvidence({ ...evidence, expectedRevision: 2 }), false);
    assert.equal(isLegacySiteBlogCoverMismatchEvidence({ ...evidence, workItemState: 'claimed' }), false);
    assert.equal(isLegacySiteBlogCoverMismatchEvidence({ ...evidence, selectedAssetId: 12 }), false);
    const plan = planPublicationPlacementRepair({
        contentItemId: 940, contentRevision: 1, acceptedRevision: 1,
        currentChannelId: 121, targetChannelId: 121,
        currentPlacement: 'feed', targetPlacement: 'article_cover'
    });
    assert.equal(plan.dedupeKey, 'art-direction:940:1:article_cover');
    assert.equal(plan.inputContextVersion, 1);
});

test('completed VC/Habr article alias decision is narrow evidence for canonical article-cover repair', () => {
    const evidence = {
        workItemState: 'completed', workItemRevision: 1, expectedRevision: 1,
        currentChannelId: 114, targetChannelId: 114,
        currentPlacement: 'article_cover', targetPlacement: 'article_cover', targetChannelType: 'vc',
        taskStatus: 'approved', visualState: 'BRIEFED', handoffState: 'blocked', selectedAssetId: null,
        decision: { decision: 'GENERATE', status: 'active', channel: 'vc',
            placement: 'article', source_content_revision: 1 }
    };
    assert.equal(isLegacyArticleCoverAliasMismatchEvidence(evidence), true);
    assert.equal(isLegacyArticleCoverAliasMismatchEvidence({ ...evidence, targetChannelType: 'habr',
        decision: { ...evidence.decision, channel: 'habr' } }), true);
    assert.equal(isLegacyArticleCoverAliasMismatchEvidence({ ...evidence, targetChannelId: 115 }), false);
    assert.equal(isLegacyArticleCoverAliasMismatchEvidence({ ...evidence,
        decision: { ...evidence.decision, placement: 'article_cover' } }), false);
    assert.equal(isLegacyArticleCoverAliasMismatchEvidence({ ...evidence, selectedAssetId: 1 }), false);
});

test('VC article cover exposes authoritative dimensions and four safe margins', () => {
    assert.deepEqual(publicationPlacementAssetContract({ type: 'vc' }, 'article_cover'), {
        placement: 'article_cover', artifact_kind: 'article_cover',
        dimensions: { width: 1200, height: 627, aspect_ratio: '1.91:1' },
        safe_area: { unit: 'px', top: 63, right: 120, bottom: 63, left: 120 },
        poll: { supported: false, configuration_mode: 'not_applicable', render_in_asset: false },
        transport: { materialization: 'article', connector_authority: 'manual_only' }
    });
});

test('completed art-direction work with an immutable BLOCKED decision is valid mismatch evidence', () => {
    assert.equal(isPublicationPlacementMismatchEvidence({
        workItemState: 'completed',
        workItemReasonCode: null,
        workItemRevision: 1,
        expectedRevision: 1,
        expectedPlacement: 'feed',
        decision: {
            decision: 'BLOCKED',
            placement: 'feed',
            source_content_revision: 1
        }
    }), true);
    assert.equal(isPublicationPlacementMismatchEvidence({
        workItemState: 'completed',
        workItemReasonCode: null,
        workItemRevision: 1,
        expectedRevision: 1,
        expectedPlacement: 'article_cover',
        decision: {
            decision: 'BLOCKED',
            placement: 'feed',
            source_content_revision: 1
        }
    }), false);
});

test('only immutable #958 Dzen feed decision can bridge its historical article-cover mismatch', () => {
    const evidence = {
        projectId: 10, taskId: 958, workItemId: 926,
        workItemState: 'completed', workItemRevision: 1, expectedRevision: 1,
        currentChannelId: 116, targetChannelId: 116,
        currentPlacement: 'article_cover', targetPlacement: 'feed',
        targetChannelType: 'dzen', taskStatus: 'approved',
        publicationMode: 'approval_required',
        decision: {
            id: 137, decision: 'BLOCKED', channel: 'dzen', status: 'active',
            placement: 'feed', source_content_revision: 1,
            reason: 'Accepted revision is ready, but Planner placement contract does not provide authoritative dimensions or safe area for Dzen feed. Do not generate or attach a visual until the placement contract is resolved.'
        }
    };
    assert.equal(isLegacyDzen958FeedMismatchEvidence(evidence), true);
    assert.equal(isPublicationPlacementMismatchEvidence({
        workItemState: evidence.workItemState,
        workItemRevision: evidence.workItemRevision,
        expectedRevision: evidence.expectedRevision,
        expectedPlacement: evidence.currentPlacement,
        decision: evidence.decision
    }), false);
    assert.equal(isLegacyDzen958FeedMismatchEvidence({ ...evidence, taskId: 962 }), false);
    assert.equal(isLegacyDzen958FeedMismatchEvidence({ ...evidence, workItemId: 927 }), false);
    assert.equal(isLegacyDzen958FeedMismatchEvidence({ ...evidence, currentPlacement: 'feed' }), false);
    assert.equal(isLegacyDzen958FeedMismatchEvidence({ ...evidence, publicationMode: 'connector_auto' }), false);
    assert.equal(isLegacyDzen958FeedMismatchEvidence({ ...evidence,
        decision: { ...evidence.decision, reason: 'Unrelated visual block' }
    }), false);
    assert.equal(isLegacyDzen958FeedMismatchEvidence({ ...evidence,
        decision: { ...evidence.decision, source_content_revision: 2 }
    }), false);
});

test('blocked Medium work with the missing-channel-contract reason is valid repair evidence', () => {
    assert.equal(isPublicationPlacementMismatchEvidence({
        workItemState: 'blocked',
        workItemReasonCode: 'missing_medium_channel_article_cover_contract',
        workItemRevision: 3,
        expectedRevision: 3,
        expectedPlacement: 'feed'
    }), true);
});

test('blocked feed work with a missing asset contract creates a distinct recovery input', () => {
    assert.equal(isPublicationPlacementMismatchEvidence({
        workItemState: 'blocked',
        workItemReasonCode: 'missing_feed_asset_contract',
        workItemRevision: 1,
        expectedRevision: 1,
        expectedPlacement: 'feed'
    }), true);
    assert.equal(planPublicationPlacementRepair({
        contentItemId: 907,
        contentRevision: 1,
        acceptedRevision: 1,
        currentChannelId: 126,
        targetChannelId: 126,
        currentPlacement: 'feed',
        targetPlacement: 'feed',
        replacementKeySuffix: 'contract-recovery:685'
    }).dedupeKey, 'art-direction:907:1:feed:contract-recovery:685');
});

test('placement repair refuses to operate on a stale accepted revision', () => {
    assert.throws(() => planPublicationPlacementRepair({
        contentItemId: 726,
        contentRevision: 2,
        acceptedRevision: 1,
        currentChannelId: 139,
        targetChannelId: 113,
        currentPlacement: 'feed',
        targetPlacement: 'article_cover'
    }), /CURRENT_REVISION_NOT_ACCEPTED/);
});

test('new art-direction input references the immutable blocker only as provenance', () => {
    assert.deepEqual(placementRepairProvenance({
        blockedWorkItemId: 399,
        blockedDecisionId: 42,
        fromChannelId: 139,
        fromPlacement: 'feed'
    }), {
        superseded_blocker: {
            work_item_id: 399,
            decision_id: 42,
            channel_id: 139,
            placement: 'feed',
            immutable: true
        }
    });
});

test('legacy blog cover repair retains the original GENERATE decision as immutable provenance', () => {
    assert.deepEqual(placementRepairProvenance({
        blockedWorkItemId: 815, blockedDecisionId: 117,
        fromChannelId: 121, fromPlacement: 'feed', kind: 'legacy_site_blog_cover'
    }), {
        superseded_input: {
            work_item_id: 815, decision_id: 117, channel_id: 121,
            placement: 'feed', immutable: true, reason: 'legacy_site_blog_cover_mismatch'
        }
    });
});

test('Medium article cover has an explicit manual-only visual contract', () => {
    assert.equal(assertCanonicalPublicationPlacement({ type: 'medium' }, 'article_cover'), 'article_cover');
    assert.throws(
        () => assertCanonicalPublicationPlacement({ type: 'medium' }, 'feed'),
        /TARGET_PLACEMENT_MISMATCH/
    );
    assert.deepEqual(publicationPlacementAssetContract({ type: 'medium' }, 'article_cover'), {
        placement: 'article_cover',
        artifact_kind: 'article_cover',
        dimensions: { width: 1200, height: 630, aspect_ratio: '1.91:1' },
        safe_area: { unit: 'px', top: 63, right: 120, bottom: 63, left: 120 },
        poll: { supported: false, configuration_mode: 'not_applicable', render_in_asset: false },
        transport: { materialization: 'article', connector_authority: 'manual_only' }
    });
});

test('site blog cover has a 1200x630 article/OG contract, not a feed-post contract', () => {
    assert.equal(assertCanonicalPublicationPlacement({ type: 'site' }, 'article_cover'), 'article_cover');
    assert.throws(() => assertCanonicalPublicationPlacement({ type: 'site' }, 'feed'), /TARGET_PLACEMENT_MISMATCH/);
    assert.deepEqual(publicationPlacementAssetContract({ type: 'site' }, 'article_cover'), {
        placement: 'article_cover', artifact_kind: 'article_cover',
        dimensions: { width: 1200, height: 630, aspect_ratio: '1.91:1' },
        safe_area: { unit: 'px', top: 63, right: 120, bottom: 63, left: 120 },
        poll: { supported: false, configuration_mode: 'not_applicable', render_in_asset: false },
        transport: { materialization: 'article', connector_authority: 'manual_only' }
    });
});

test('Medium placement repair rematerializes a manual article handoff', () => {
    const repaired = repairMaterializedPublicationProjection({
        assets: {
            action: {
                id: 'medium-article',
                channel: 'operational',
                account_ref: null,
                action_type: 'operational_feed:publish'
            }
        },
        qualityReport: {
            handoff_bundle: {
                mode: 'manual',
                account: { ref: null, details: {} },
                task: { channel: 'operational', action_type: 'operational_feed:publish', placement: 'feed' },
                manual_checklist: ['Post from account: specified account in plan']
            }
        },
        metrics: { account_ref: null },
        channel: { id: 200, name: 'innokenty_medium', type: 'medium' },
        placement: 'article_cover'
    });

    assert.equal(repaired.assets.account_ref, 'innokenty_medium');
    assert.equal(repaired.assets.action.channel, 'medium');
    assert.equal(repaired.assets.action.action_type, 'medium:manual_content');
    assert.equal(repaired.qualityReport.handoff_bundle.account.ref, 'innokenty_medium');
    assert.equal(repaired.qualityReport.handoff_bundle.task.placement, 'article_cover');
    assert.equal(repaired.qualityReport.handoff_bundle.placement_contract.transport.connector_authority, 'manual_only');
    assert.equal(repaired.metrics.account_ref, 'innokenty_medium');
});

test('Dzen short repair replaces stale article action with feed post without changing body', () => {
    const repaired = repairMaterializedPublicationProjection({
        assets: { action: { action_type: 'dzen_article_cover:publish', content: 'accepted rev1' } },
        qualityReport: { handoff_bundle: {
            mode: 'automated',
            task: { action_type: 'dzen_article_cover:publish', placement: 'article_cover' },
            publication: { body: 'accepted rev1' }
        } },
        channel: { id: 116, name: 'analystcraft_dzen', type: 'dzen' },
        placement: 'feed'
    });
    assert.equal(repaired.assets.action.action_type, 'dzen_feed:publish');
    assert.equal(repaired.qualityReport.handoff_bundle.task.action_type, 'dzen_feed:publish');
    assert.equal(repaired.qualityReport.handoff_bundle.task.placement, 'feed');
    assert.equal(repaired.qualityReport.handoff_bundle.publication.body, 'accepted rev1');
    assert.deepEqual(repaired.qualityReport.handoff_bundle.transport,
        { materialization: 'feed_post', connector_authority: 'configured' });
    assert.equal(repaired.qualityReport.handoff_bundle.placement_contract.dimensions, null);
});

test('blocked visual placement mismatch uses the existing owner repair evidence contract', () => {
    const evidence = { workItemState: 'blocked', workItemReasonCode: 'visual_placement_mismatch',
        workItemRevision: 2, expectedRevision: 2, expectedPlacement: 'feed' };
    assert.equal(isPublicationPlacementMismatchEvidence(evidence), true);
    assert.equal(isPublicationPlacementMismatchEvidence({ ...evidence, workItemReasonCode: 'channel_placement_mismatch' }), true);
    for (const workItemState of ['available', 'claimed', 'waiting_approval', 'completed', 'cancelled']) {
        assert.equal(isPublicationPlacementMismatchEvidence({ ...evidence, workItemState }), false);
    }
    assert.equal(isPublicationPlacementMismatchEvidence({ ...evidence, expectedRevision: 3 }), false);
    for (const workItemReasonCode of [null, '', 'provider_result_uncertain', 'permission_denied', 'unknown']) {
        assert.equal(isPublicationPlacementMismatchEvidence({ ...evidence, workItemReasonCode }), false);
    }
});
