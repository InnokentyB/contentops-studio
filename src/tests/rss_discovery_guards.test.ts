import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { stubHttps } from './public_https_fixture';
import { rssDiscoveryDiagnostic } from '../services/rss_discovery_diagnostics';
import Fastify from 'fastify';
import channels from '../routes/projects/channels.routes';
import auth from '../services/auth.service';
import prisma from '../db';
import { discoverChannelRssMatches, verifyManualPublicationUrl } from '../services/manual_reconciliation_verifier';

const url = 'https://feed.example/path?q=1';

test('RSS and permalink probes connect to the vetted IP with the original TLS and HTTP identity', async (t) => {
    let lookups = 0;
    const lookupImpl = async () => { lookups++; return [{ address: '93.184.216.34' }]; };
    const calls = stubHttps(t, { body: '<rss><channel></channel></rss>' });
    t.mock.method(globalThis, 'fetch', async () => assert.fail('unbound fetch'));
    await discoverChannelRssMatches({ rss_url: url }, [], { lookupImpl });
    await verifyManualPublicationUrl(url, {}, { probeHttp: true, lookupImpl });
    assert.equal(lookups, 2);
    assert.equal(calls.length, 2);
    for (const options of calls) {
        assert.equal(options.hostname, '93.184.216.34');
        assert.equal(options.servername, 'feed.example');
        assert.equal(options.rejectUnauthorized, true);
        assert.equal(options.agent, false);
        assert.equal(options.path, '/path?q=1');
        assert.equal((options.headers as Record<string, string>).Host, 'feed.example');
    }
});

test('RSS discovery serializes safe configuration and network diagnostics in the actual route', async (t) => {
    const app = Fastify();
    t.after(() => app.close());
    let config: Record<string, string> = {};
    let access = true;
    t.mock.method(auth, 'hasProjectAccess', async () => access);
    const channel = prisma.socialChannel.findFirst;
    const tasks = prisma.contentItem.findMany;
    Object.defineProperty(prisma.socialChannel, 'findFirst', { configurable: true, value: async () => ({ id: 2, config }) });
    Object.defineProperty(prisma.contentItem, 'findMany', { configurable: true, value: async () => [] });
    t.after(() => {
        Object.defineProperty(prisma.socialChannel, 'findFirst', { value: channel });
        Object.defineProperty(prisma.contentItem, 'findMany', { value: tasks });
    });
    app.addHook('onRequest', async (req) => { Object.assign(req, { user: { id: 1 } }); });
    await app.register(channels);
    const read = () => app.inject({ method: 'POST', url: '/api/projects/1/channels/2/discover-rss-matches' });
    access = false;
    assert.equal((await read()).statusCode, 403);
    access = true;
    const dns = await import('node:dns/promises');
    t.mock.method(dns.default, 'lookup', async () => { throw Error('SENSITIVE_VALUE'); });
    for (const [rss, code, retry] of [
        ['', 'RSS_URL_NOT_CONFIGURED', false], ['http://feed.example', 'UNSAFE_PUBLIC_URL', false],
        [url, 'RSS_DNS_FAILED', true],
    ] as const) {
        config = { rss_url: rss };
        const response = await read();
        assert.equal(response.statusCode, 400);
        const body = response.json();
        assert.equal(body.code, code);
        assert.ok(body.error && body.message && body.remediation && body.retryGuidance);
        assert.equal(body.retryAllowed, retry);
        assert.doesNotMatch(response.body, /SENSITIVE_VALUE|feed.example/);
    }
});

test('mixed or invalid DNS answers block the whole read before connecting', async (t) => {
    const calls = stubHttps(t, { body: '' });
    for (const address of ['127.0.0.1', '169.254.169.254', '::ffff:7f00:1', 'fc00::1', 'not-an-address']) {
        const lookupImpl = async () => [{ address: '93.184.216.34' }, { address }];
        await assert.rejects(discoverChannelRssMatches({ rss_url: url }, [], { lookupImpl }), /UNSAFE_PUBLIC_URL/);
    }
    await assert.rejects(discoverChannelRssMatches({ rss_url: url }, [], { lookupImpl: async () => [] }), /RSS_DNS_FAILED/);
    assert.deepEqual(calls, []);
});

test('direct RSS reads never follow redirects and distinguish HTTP, format and size failures', async (t) => {
    const fixture = { status: 200, body: '' };
    const calls = stubHttps(t, fixture);
    const lookupImpl = async () => [{ address: '2606:4700:4700::1111' }];
    const read = () => discoverChannelRssMatches({ rss_url: url }, [], { lookupImpl });
    for (const [status, body, code, retryAllowed] of [
        [302, '', 'RSS_HTTP_REJECTED', false], [404, '', 'RSS_HTTP_REJECTED', false],
        [503, '', 'RSS_FETCH_FAILED', true], [429, '', 'RSS_FETCH_FAILED', true],
        [200, '<html/>', 'RSS_INVALID_FEED', false],
        [200, '<rss>' + 'x'.repeat(512 * 1024) + '</rss>', 'RSS_TOO_LARGE', false],
    ] as const) {
        Object.assign(fixture, { status, body });
        const before = calls.length;
        await assert.rejects(read(), (error: unknown) => {
            const diagnostic = rssDiscoveryDiagnostic(error);
            assert.equal(diagnostic.code, code);
            assert.equal(diagnostic.retryAllowed, retryAllowed);
            return true;
        });
        assert.equal(calls.length, before + 1);
        assert.equal(calls[before].hostname, '2606:4700:4700::1111');
    }
});

test('network, timeout and unclassified errors are distinct and never reflect exceptions', async (t) => {
    const lookupImpl = async () => [{ address: '93.184.216.34' }];
    t.mock.method(https, 'request', () => { throw Error('SENSITIVE_VALUE'); });
    const read = () => discoverChannelRssMatches({ rss_url: url }, [], { lookupImpl });
    await assert.rejects(read(), /RSS_NETWORK_FAILED/);
    const controller = new AbortController();
    controller.abort();
    t.mock.method(AbortSignal, 'timeout', () => controller.signal);
    await assert.rejects(read(), /RSS_TIMEOUT/);
    const failure = rssDiscoveryDiagnostic(Error('SENSITIVE_VALUE'));
    assert.equal(failure.code, 'RSS_DISCOVERY_FAILED');
    assert.equal(failure.retryAllowed, false);
    assert.doesNotMatch(JSON.stringify(failure), /SENSITIVE_VALUE/);
});
