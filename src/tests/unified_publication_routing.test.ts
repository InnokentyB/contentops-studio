import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN ||= '123456:test-token';
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_KEY ||= 'test-supabase-key';

import { prepareChannelConfigForStorage } from '../utils/channel.utils';

async function loadEvaluator() {
    return (await import('../services/unified_publication_prisma')).evaluateUnifiedAdapterReadiness;
}

async function loadAlbumExtractor() {
    return (await import('../services/unified_publication_prisma')).extractTelegramAlbumImageUrls;
}

function makeChannel(type: string, config: Record<string, unknown> = {}, isActive = true) {
    return {
        channel: {
            id: 50,
            project_id: 1,
            name: `Channel ${type}`,
            type,
            is_active: isActive,
            config,
        },
    };
}

test('unified adapter readiness fails closed for manual-only, browser-governed, unknown, and inactive channels', async () => {
    const evaluateUnifiedAdapterReadiness = await loadEvaluator();
    assert.equal(evaluateUnifiedAdapterReadiness(1, { channel: null }), false);
    assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('telegram', { telegram_channel_id: '-100123' }, false)), false);

    for (const type of ['setka', 'x', 'medium', 'tproger', 'substack', 'tenchat', 'youtube', 'instagram', 'tiktok', 'site', 'tilda', 'hackernews', 'indiehackers', 'unknown_platform']) {
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel(type)), false, `expected ${type} to be not ready`);
    }
});

test('unified adapter readiness checks real transport credentials for Habr, VC, DEV.to, Telegram, Threads', async () => {
    const evaluateUnifiedAdapterReadiness = await loadEvaluator();
    const previousKey = process.env.CHANNEL_SECRETS_KEY;
    process.env.CHANNEL_SECRETS_KEY = 'test-only-channel-secret-key-at-least-32-chars';
    try {
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('habr', {})), false);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('habr', { api_token: 'legacy-unused' })), false);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('habr', { webhook_url: 'https://hooks.example.com/habr' })), true);

        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('vc', {})), false);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('vc', { access_token: 'tok' })), false);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('vc', { access_token: 'tok', subsite_id: 'sub' })), true);

        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('devto', {})), false);
        const devtoStored = prepareChannelConfigForStorage('devto', { api_key: 'forem-key' });
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('devto', devtoStored)), true);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('devto', { ...devtoStored, workflow_mode: 'manual_handoff' })), false);

        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('telegram', {})), false);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('telegram', { telegram_channel_id: '-100555' })), true);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('telegram', { telegram_channel_id: '-100555', workflow_mode: 'manual_handoff' })), false);

        const threadsStored = prepareChannelConfigForStorage('threads', { threads_user_id: 'u1', access_token: 't1' });
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('threads', {})), false);
        assert.equal(evaluateUnifiedAdapterReadiness(1, makeChannel('threads', threadsStored)), true);
    } finally {
        if (previousKey === undefined) delete process.env.CHANNEL_SECRETS_KEY;
        else process.env.CHANNEL_SECRETS_KEY = previousKey;
    }
});

test('unified adapter readiness gates LinkedIn on env flag and verified credentials', async () => {
    const evaluateUnifiedAdapterReadiness = await loadEvaluator();
    assert.equal(
        evaluateUnifiedAdapterReadiness(1, makeChannel('linkedin', {}), {
            linkedInEnabled: () => false,
            linkedInCredentials: () => ({ token: 'tok', metadata: null, verified: true }),
        }),
        false
    );
    assert.equal(
        evaluateUnifiedAdapterReadiness(1, makeChannel('linkedin', {}), {
            linkedInEnabled: () => true,
            linkedInCredentials: () => ({ token: 'tok', metadata: null, verified: false }),
        }),
        false
    );
    assert.equal(
        evaluateUnifiedAdapterReadiness(1, makeChannel('linkedin', {}), {
            linkedInEnabled: () => true,
            linkedInCredentials: () => ({ token: 'tok', metadata: null, verified: true }),
        }),
        true
    );
});

test('extractTelegramAlbumImageUrls extracts valid 2..10 albums and ignores single/oversized arrays', async () => {
    const extractTelegramAlbumImageUrls = await loadAlbumExtractor();
    assert.deepEqual(
        extractTelegramAlbumImageUrls({
            carousel_images: [' https://cdn.example.com/1.png ', 'https://cdn.example.com/2.png'],
        }),
        ['https://cdn.example.com/1.png', 'https://cdn.example.com/2.png']
    );
    assert.deepEqual(
        extractTelegramAlbumImageUrls({
            media_urls: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://cdn.example.com/c.jpg'],
        }),
        ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://cdn.example.com/c.jpg']
    );
    assert.equal(extractTelegramAlbumImageUrls({ carousel_images: ['https://cdn.example.com/only-one.png'] }), undefined);
    assert.equal(
        extractTelegramAlbumImageUrls({
            carousel_images: Array.from({ length: 11 }, (_, i) => `https://cdn.example.com/${i}.png`),
        }),
        undefined
    );
    assert.equal(extractTelegramAlbumImageUrls(null), undefined);
});
