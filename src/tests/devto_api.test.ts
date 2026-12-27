import test from 'node:test';
import assert from 'node:assert/strict';
import { isDevtoApiReady, publishDevtoArticle } from '../services/devto_api.service';
import { prepareChannelConfigForStorage } from '../utils/channel.utils';

test('isDevtoApiReady honors encrypted keys and respects manual-only mode', () => {
    const previousKey = process.env.CHANNEL_SECRETS_KEY;
    process.env.CHANNEL_SECRETS_KEY = 'test-only-channel-secret-key-at-least-32-chars';
    try {
        assert.equal(isDevtoApiReady({}), false);
        const stored = prepareChannelConfigForStorage('devto', { api_key: 'secret-forem-key' });
        assert.equal(isDevtoApiReady(stored), true);
        assert.equal(isDevtoApiReady({ ...stored, workflow_mode: 'manual_handoff' }), false);
        assert.equal(isDevtoApiReady({ ...stored, execution_modes: ['manual'] }), false);
    } finally {
        if (previousKey === undefined) delete process.env.CHANNEL_SECRETS_KEY;
        else process.env.CHANNEL_SECRETS_KEY = previousKey;
    }
});

test('publishDevtoArticle posts normalized payload and returns verified receipt', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const result = await publishDevtoArticle(
        { api_key: 'forem-key-123' },
        {
            title: 'Engineering Notes',
            bodyMarkdown: '# Heading\n\nBody text.',
            coverImageUrl: 'https://cdn.example.com/cover.png',
            canonicalUrl: 'https://example.com/blog/engineering-notes',
            tags: ['TypeScript', 'Node.js', 'AI-Agents', 'Testing', 'ExtraIgnored'],
            series: 'Architecture',
        },
        async (input, init) => {
            capturedUrl = String(input);
            capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
            capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
            return new Response(
                JSON.stringify({ id: 4242, url: 'https://dev.to/author/engineering-notes-4242', slug: 'engineering-notes-4242' }),
                { status: 201, headers: { 'Content-Type': 'application/json' } }
            );
        }
    );

    assert.equal(capturedUrl, 'https://dev.to/api/articles');
    assert.equal(capturedHeaders['api-key'], 'forem-key-123');
    assert.deepEqual(capturedBody.article, {
        title: 'Engineering Notes',
        body_markdown: '# Heading\n\nBody text.',
        published: true,
        main_image: 'https://cdn.example.com/cover.png',
        canonical_url: 'https://example.com/blog/engineering-notes',
        tags: ['typescript', 'nodejs', 'aiagents', 'testing'],
        series: 'Architecture',
    });
    assert.deepEqual(result, {
        id: 4242,
        url: 'https://dev.to/author/engineering-notes-4242',
        slug: 'engineering-notes-4242',
    });
});

test('publishDevtoArticle separates 4xx pre-submit failures from 5xx/network uncertainty', async () => {
    await assert.rejects(
        () => publishDevtoArticle(
            { api_key: 'forem-key-123' },
            { title: 'Title', bodyMarkdown: 'Body' },
            async () => new Response('unprocessable', { status: 422 })
        ),
        /\[DEVTO_API_FAILED_BEFORE_SUBMIT:422\]/
    );

    await assert.rejects(
        () => publishDevtoArticle(
            { api_key: 'forem-key-123' },
            { title: 'Title', bodyMarkdown: 'Body' },
            async () => new Response('server error', { status: 503 })
        ),
        /\[DEVTO_API_UNCERTAIN_AFTER_SUBMIT\]/
    );

    await assert.rejects(
        () => publishDevtoArticle(
            { api_key: 'forem-key-123' },
            { title: 'Title', bodyMarkdown: 'Body' },
            async () => {
                throw new Error('socket hang up');
            }
        ),
        /\[DEVTO_API_UNCERTAIN_AFTER_SUBMIT\]/
    );

    await assert.rejects(
        () => publishDevtoArticle(
            { api_key: 'forem-key-123' },
            { title: 'Title', bodyMarkdown: 'Body' },
            async () => new Response(JSON.stringify({ id: 1, url: 'https://evil.example/post' }), { status: 201 })
        ),
        /\[DEVTO_API_UNCERTAIN_AFTER_SUBMIT\]/
    );
});
