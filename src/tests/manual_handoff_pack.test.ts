import test from 'node:test';
import assert from 'node:assert/strict';
import { buildManualHandoffPack, formatTextForPlatform } from '../services/manual_handoff_pack';
import type { UnifiedTaskRecord } from '../services/unified_publication.service';

test('formatTextForPlatform strips Markdown markers for plain_text and preserves markdown verbatim', () => {
    const raw = '## Heading\r\n\r\nThis is **bold** and __important__.\r\n\r\n\r\nSecond paragraph.';
    assert.equal(
        formatTextForPlatform(raw, 'plain_text'),
        'Heading\n\nThis is bold and important.\n\nSecond paragraph.'
    );
    assert.equal(
        formatTextForPlatform(raw, 'markdown'),
        '## Heading\n\nThis is **bold** and __important__.\n\n\r\n'.replace('\r', '') + 'Second paragraph.'
    );
});

test('buildManualHandoffPack produces deterministic packageHash, formatted copy, canonical link, and checklist', () => {
    const task: UnifiedTaskRecord = {
        id: 1,
        project_id: 2,
        channel_id: 3,
        status: 'ready_for_execution',
        handoff_state: 'ready',
        text_state: 'accepted',
        visual_state: 'APPROVED',
        visual_placement: 'article_cover',
        publication_mode: 'approval_required',
        draft_text: '# Title\n\nBody with **emphasis**.',
        published_link: null,
        assets: {
            canonical_url: 'https://blog.example.com/original-article',
            carousel_images: ['https://cdn.example.com/1.png', 'https://cdn.example.com/2.png'],
        },
        channel: {
            id: 3,
            project_id: 2,
            name: 'Tproger Author',
            type: 'tproger',
            is_active: true,
            config: {
                profile_url: 'https://tproger.ru/author/example',
                editor_url: 'https://tproger.ru/dashboard',
                rss_url: 'https://tproger.ru/feed/',
                text_format: 'plain_text',
            },
        },
        selected_asset: {
            id: 4,
            status: 'approved',
            placement: 'article_cover',
            file_url: 'https://cdn.example.com/cover.png',
            provenance: { planner_storage: { sha256: 'a'.repeat(64) } },
        },
        publication_fact: null,
    };

    const pack = buildManualHandoffPack(task);
    assert.equal(pack.protocol, 'manual-handoff-pack/1');
    assert.match(String(pack.packageHash), /^[a-f0-9]{64}$/);
    assert.equal(pack.platform, 'tproger');
    assert.equal(pack.transport, 'manual_handoff');
    assert.equal(pack.textFormat, 'plain_text');
    assert.equal(pack.formattedText, 'Title\n\nBody with emphasis.');
    assert.equal(pack.canonicalUrl, 'https://blog.example.com/original-article');
    assert.equal(pack.albumUrls.length, 2);
    assert.ok(pack.checklist.some((step) => step.includes('2 approved album images')));
});
