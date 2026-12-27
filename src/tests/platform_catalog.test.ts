import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getPlatformSpec,
    isManualOnlyPlatform,
    listPlatformCatalog,
    normalizePlatformType,
} from '../services/platform_catalog';
import {
    assertCanonicalPublicationPlacement,
    canonicalPlacementsForChannel,
    isKnownPublicationPlacement,
    publicationPlacementAssetContract,
} from '../services/publication_placement_contract';
import publicationAdapterService from '../services/publication_adapter.service';
import {
    prepareChannelConfigForStorage,
    resolveEffectiveChannelConfig,
    sanitizeChannelConfig,
} from '../utils/channel.utils';

test('platform catalog normalizes aliases and exposes unique canonical entries', () => {
    const catalog = listPlatformCatalog();
    const types = new Set(catalog.map((item) => item.type));
    assert.equal(types.size, catalog.length);
    assert.equal(normalizePlatformType('zen'), 'dzen');
    assert.equal(normalizePlatformType('zen_article'), 'dzen');
    assert.equal(normalizePlatformType('habr_article'), 'habr');
    assert.equal(normalizePlatformType('vc_article'), 'vc');
    assert.equal(normalizePlatformType('odnoklassniki'), 'ok');
    assert.equal(normalizePlatformType('telegram_chat'), 'telegram');
    assert.equal(getPlatformSpec('tproger')?.deliveryClass, 'manual_only');
    assert.equal(getPlatformSpec('devto')?.deliveryClass, 'direct_api');
    assert.equal(isManualOnlyPlatform('substack'), true);
    assert.equal(isManualOnlyPlatform('telegram'), false);
});

test('manual-only platforms declare canonical placements and manual handoff capabilities', () => {
    for (const type of ['tproger', 'substack']) {
        assert.ok(canonicalPlacementsForChannel({ type }).includes('article_cover'));
        const contract = publicationPlacementAssetContract({ type }, 'article_cover');
        assert.deepEqual(contract.dimensions, { width: 1200, height: 630, aspect_ratio: '1.91:1' });
        assert.deepEqual(contract.transport, { materialization: 'article', connector_authority: 'manual_only' });
        assert.equal(isKnownPublicationPlacement({ type }, 'article_cover'), true);
        const adapter = publicationAdapterService.buildAdapterConfig('acct', { platform: type });
        assert.equal(adapter.capability_flags.manual_handoff, true);
    }
    for (const type of ['tilda', 'indiehackers']) {
        const contract = publicationPlacementAssetContract({ type }, 'article_cover');
        assert.deepEqual(contract.dimensions, { width: 1200, height: 630, aspect_ratio: '1.91:1' });
        assert.deepEqual(contract.transport, { materialization: 'article', connector_authority: 'manual_only' });
        assert.equal(
            isKnownPublicationPlacement({ type, config: { canonical_placements: ['feed'], execution_modes: ['manual'] } }, 'feed'),
            true
        );
    }

    for (const type of ['youtube', 'tiktok']) {
        assert.deepEqual(canonicalPlacementsForChannel({ type }), ['video_cover', 'short']);
        assert.equal(assertCanonicalPublicationPlacement({ type }, 'short'), 'short');
        const shortContract = publicationPlacementAssetContract({ type }, 'short');
        assert.equal(shortContract.artifact_kind, 'clip');
        assert.deepEqual(shortContract.dimensions, { width: 1080, height: 1920, aspect_ratio: '9:16' });
        assert.deepEqual(shortContract.accepted_mime_types, ['video/mp4']);
        assert.equal(shortContract.transport.connector_authority, 'manual_only');

        const coverContract = publicationPlacementAssetContract({ type }, 'video_cover');
        assert.deepEqual(coverContract.dimensions, { width: 1280, height: 720, aspect_ratio: '16:9' });
        assert.equal(coverContract.transport.connector_authority, 'manual_only');
    }
});

test('Telegram supports album placement contract with 4:5 portrait geometry', () => {
    assert.ok(canonicalPlacementsForChannel({ type: 'telegram' }).includes('album'));
    const contract = publicationPlacementAssetContract({ type: 'telegram' }, 'album');
    assert.equal(contract.artifact_kind, 'feed');
    assert.deepEqual(contract.dimensions, { width: 1080, height: 1350, aspect_ratio: '4:5' });
    assert.deepEqual(contract.accepted_mime_types, ['image/png', 'image/jpeg']);
    assert.deepEqual(contract.transport, { materialization: 'feed_post', connector_authority: 'configured' });
});

test('DEV.to switches to configured authority only when an API key is present and not manual-only', () => {
    assert.equal(publicationPlacementAssetContract({ type: 'devto' }, 'article_cover').transport.connector_authority, 'manual_only');
    assert.equal(
        publicationPlacementAssetContract({ type: 'devto', config: { api_key_encrypted: 'enc:v1:abc' } }, 'article_cover').transport.connector_authority,
        'configured'
    );
    assert.equal(
        publicationPlacementAssetContract({ type: 'devto', config: { api_key_encrypted: 'enc:v1:abc', execution_modes: ['manual'] } }, 'article_cover').transport.connector_authority,
        'manual_only'
    );
});

test('DEV.to API key is encrypted at rest, masked in responses, and decrypted for execution', () => {
    const previousKey = process.env.CHANNEL_SECRETS_KEY;
    process.env.CHANNEL_SECRETS_KEY = 'test-only-channel-secret-key-at-least-32-chars';
    try {
        const stored = prepareChannelConfigForStorage('devto', {
            profile_url: 'https://dev.to/example',
            api_key: 'forem-secret-api-key',
        });
        assert.equal(stored.api_key, undefined);
        assert.match(String(stored.api_key_encrypted), /^enc:v1:/);
        assert.equal(JSON.stringify(stored).includes('forem-secret-api-key'), false);

        const sanitized = sanitizeChannelConfig('devto', stored);
        assert.equal(sanitized.api_key, '******');
        assert.equal(sanitized.api_key_encrypted, undefined);

        const resolved = resolveEffectiveChannelConfig('devto', stored);
        assert.equal(resolved.api_key, 'forem-secret-api-key');
        assert.equal(resolved.api_key_encrypted, undefined);
    } finally {
        if (previousKey === undefined) delete process.env.CHANNEL_SECRETS_KEY;
        else process.env.CHANNEL_SECRETS_KEY = previousKey;
    }
});
