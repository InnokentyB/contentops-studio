import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveEffectiveTransport } from '../services/publication_transport';
import { getPlatformSpec } from '../services/platform_catalog';
import { publicationPlacementAssetContract, canonicalPlacementsForChannel } from '../services/publication_placement_contract';

test('VK and Dzen mandatory adapter route cannot be overridden by channel config', () => {
    for (const type of ['vk', 'dzen', 'zen', 'zen_article']) {
        const res = resolveEffectiveTransport({
            type,
            config: { delivery_transport: 'manual_handoff', workflow_mode: 'manual_handoff', execution_modes: ['manual'] },
        });
        assert.equal(res.transport, 'remote_browser');
        assert.equal(res.source, 'policy_enforced');
    }
});

test('custom_manual always uses manual_handoff and exposes explicit placement contracts', () => {
    const res = resolveEffectiveTransport({
        type: 'custom_manual',
        config: { delivery_transport: 'api' },
    });
    assert.equal(res.transport, 'manual_handoff');
    assert.equal(res.source, 'policy_enforced');
    assert.equal(getPlatformSpec('custom_manual')?.textFormat, 'markdown');
    assert.deepEqual(canonicalPlacementsForChannel({ type: 'custom_manual' }), ['article_cover', 'feed', 'video_cover']);
    assert.deepEqual(
        publicationPlacementAssetContract({ type: 'custom_manual' }, 'article_cover').dimensions,
        { width: 1200, height: 630, aspect_ratio: '1.91:1' }
    );
    assert.deepEqual(
        publicationPlacementAssetContract({ type: 'custom_manual' }, 'feed').dimensions,
        { width: 1080, height: 1350, aspect_ratio: '4:5' }
    );
    assert.deepEqual(
        publicationPlacementAssetContract({ type: 'custom_manual' }, 'short').dimensions,
        { width: 1080, height: 1920, aspect_ratio: '9:16' }
    );
});

test('orthogonal transport override allows seamless downgrade and ignores unsupported api overrides', () => {
    assert.deepEqual(
        resolveEffectiveTransport({ type: 'telegram', config: { delivery_transport: 'manual_handoff' } }),
        { platform: 'telegram', transport: 'manual_handoff', source: 'channel_override', reason: 'explicit_manual_handoff_override' }
    );
    assert.deepEqual(
        resolveEffectiveTransport({ type: 'devto', config: { delivery_transport: 'api' } }),
        { platform: 'devto', transport: 'api', source: 'channel_override', reason: 'explicit_api_override' }
    );
    assert.deepEqual(
        resolveEffectiveTransport({ type: 'tproger', config: { delivery_transport: 'api' } }),
        { platform: 'tproger', transport: 'manual_handoff', source: 'catalog_default', reason: 'catalog_manual_only' }
    );
    assert.deepEqual(
        resolveEffectiveTransport({ type: 'threads', config: { delivery_transport: 'remote_browser' } }),
        { platform: 'threads', transport: 'remote_browser', source: 'channel_override', reason: 'explicit_remote_browser_override' }
    );
    assert.deepEqual(
        resolveEffectiveTransport({ type: 'unknown_vendor', config: { delivery_transport: 'api' } }),
        { platform: 'unknown_vendor', transport: 'manual_handoff', source: 'catalog_default', reason: 'unknown_platform_fail_closed' }
    );
});
