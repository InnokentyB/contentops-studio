import test from 'node:test';
import assert from 'node:assert/strict';
import {
    assertSafePublicHttpsUrl,
    discoverChannelRssMatches,
    isDomainAllowedForChannel,
    matchFeedEntriesToPendingTasks,
    parseFeedEntries,
    verifyManualPublicationUrl,
} from '../services/manual_reconciliation_verifier';

test('assertSafePublicHttpsUrl rejects insecure, internal, credentialed, and IP-literal URLs', () => {
    assert.equal(assertSafePublicHttpsUrl('https://tproger.ru/articles/example').hostname, 'tproger.ru');
    for (const bad of [
        'http://tproger.ru/articles/example',
        'https://user:pass@tproger.ru/a',
        'https://localhost/feed',
        'https://service.internal/feed',
        'https://printer.local/feed',
        'https://127.0.0.1/feed',
        'https://169.254.169.254/latest/meta-data',
        'https://[::1]/feed',
        'https://example.com:8443/feed',
    ]) {
        assert.throws(() => assertSafePublicHttpsUrl(bad), /\[UNSAFE_PUBLIC_URL\]/, `should reject ${bad}`);
    }
});

test('isDomainAllowedForChannel matches exact domain and subdomains', () => {
    const config = { profile_url: 'https://www.example.com/blog' };
    assert.equal(isDomainAllowedForChannel(new URL('https://example.com/post-1'), config).allowed, true);
    assert.equal(isDomainAllowedForChannel(new URL('https://news.example.com/post-1'), config).allowed, true);
    assert.equal(isDomainAllowedForChannel(new URL('https://evil-example.com/post-1'), config).allowed, false);
    assert.equal(isDomainAllowedForChannel(new URL('https://other.org/post-1'), {}).allowed, true);
});

test('verifyManualPublicationUrl enforces domain match, blocks private DNS, and extracts title/canonical', async () => {
    await assert.rejects(
        () => verifyManualPublicationUrl('https://wrong.example/post', { allowed_domain: 'tproger.ru' }),
        /\[PERMALINK_DOMAIN_MISMATCH\]/
    );

    await assert.rejects(
        () => verifyManualPublicationUrl('https://tproger.ru/post', { allowed_domain: 'tproger.ru' }, {
            probeHttp: true,
            lookupImpl: async () => [{ address: '127.0.0.1' }],
        }),
        /\[UNSAFE_PUBLIC_URL\]/
    );

    const verified = await verifyManualPublicationUrl(
        'https://tproger.ru/articles/test-post',
        { profile_url: 'https://tproger.ru/author/demo' },
        {
            probeHttp: true,
            lookupImpl: async () => [{ address: '93.184.216.34' }],
            fetchImpl: async () => new Response(
                '<html><head><title>Test Post Title</title><link rel="canonical" href="https://blog.example.com/test-post" /></head><body>ok</body></html>',
                { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
            ),
        }
    );
    assert.equal(verified.domainMatched, true);
    assert.equal(verified.httpStatus, 200);
    assert.equal(verified.titleObserved, 'Test Post Title');
    assert.equal(verified.canonicalObserved, 'https://blog.example.com/test-post');
});

test('parseFeedEntries and matchFeedEntriesToPendingTasks handle RSS 2.0 and Atom 1.0 feeds', () => {
    const rss = `<?xml version="1.0"?>
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[Как проектировать очередь публикаций без дублей]]></title>
        <link>https://blog.example.com/queue-without-dupes</link>
        <pubDate>Sun, 27 Dec 2026 10:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;
    const atom = `<?xml version="1.0"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>Engineering Notes &amp; Queues</title>
        <link href="https://blog.example.com/engineering-notes" />
        <published>2026-12-27T11:00:00Z</published>
      </entry>
    </feed>`;

    const entries = [...parseFeedEntries(rss), ...parseFeedEntries(atom)];
    assert.equal(entries.length, 2);
    assert.equal(entries[1].title, 'Engineering Notes & Queues');

    const matches = matchFeedEntriesToPendingTasks(entries, [
        { id: 10, title: 'Очередь публикаций без дублей: разбор', draft_text: null },
        { id: 11, title: 'Completely unrelated cooking recipe', draft_text: null },
    ]);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].taskId, 10);
    assert.equal(matches[0].entryLink, 'https://blog.example.com/queue-without-dupes');
    assert.equal(matches[0].confidence, 'high');
});

test('discoverChannelRssMatches validates rss_url and returns read-only candidate matches', async () => {
    const result = await discoverChannelRssMatches(
        { rss_url: 'https://blog.example.com/rss.xml' },
        [{ id: 20, title: 'Engineering Notes & Queues', draft_text: null }],
        {
            lookupImpl: async () => [{ address: '93.184.216.34' }],
            fetchImpl: async () => new Response(
                '<rss><channel><item><title>Engineering Notes &amp; Queues</title><link>https://blog.example.com/eng</link></item></channel></rss>',
                { status: 200, headers: { 'content-type': 'application/xml' } }
            ),
        }
    );
    assert.equal(result.scannedEntries, 1);
    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0].taskId, 20);
});
