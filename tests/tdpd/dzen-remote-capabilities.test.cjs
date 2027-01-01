const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { fetchDzenRemoteCapabilities } = require('../../src/services/dzen_remote_capabilities.ts');
const { isToolAllowedForProfile } = require('../../src/mcp/capabilities.ts');

const config = {
    endpoint: 'https://adapter.example.invalid/dzen/deliver',
    bearerToken: 'CANARY_DZEN_SECRET',
    projectId: 71,
    accountId: '5f9b8c7d6e5f4a3b2c1d0e9f',
    installationId: 'dzen-fixture',
};

const baseReport = {
    protocol: 'planner-delivery-capabilities/1',
    provider: 'dzen',
    projectId: 71,
    accountId: '5f9b8c7d6e5f4a3b2c1d0e9f',
    installationId: 'dzen-fixture',
    buildSha256: 'a'.repeat(64),
    evidenceBasis: 'self_reported_code',
    formats: ['article_image', 'post_image'],
    maxPackageBytes: 65536,
    chromiumSandbox: true,
    nativeSession: 'NOT_CHECKED',
    publicationAuthorized: false,
};

const verifiedReport = {
    ...baseReport,
    verificationProtocol: 'planner-dzen-publication-verification/1',
    nativePublicationProof: 'dzen-native-publication/1',
    deliveryOperation: 'deliver_verified',
    verifiedFormats: ['article_image'],
};

test('Dzen capability command calls registered same-origin /dzen/capabilities and preserves native UNKNOWN', async () => {
    for (const report of [baseReport, verifiedReport]) {
        const result = await fetchDzenRemoteCapabilities(config, async (url, args) => {
            assert.equal(url.href, 'https://adapter.example.invalid/dzen/capabilities');
            assert.equal(args.method, 'GET');
            assert.equal(args.redirect, 'error');
            assert.equal(args.body, undefined);
            return Response.json(report);
        });
        assert.equal(result.provider, 'dzen');
        assert.equal(result.nativeSession, 'NOT_CHECKED');
        assert.equal(result.publicationAuthorized, false);
        assert.ok(!JSON.stringify(result).includes('CANARY'));
    }
});

test('Malformed/foreign/oversize/unsupported Dzen capability cannot prove readiness or leak provider response', async () => {
    for (const body of [
        { ...baseReport, projectId: 72 },
        { ...baseReport, accountId: 'other-account' },
        { ...baseReport, provider: 'vk' },
        { ...baseReport, secret: 'CANARY_DZEN_SECRET' },
        'x'.repeat(17000),
    ]) {
        await assert.rejects(
            fetchDzenRemoteCapabilities(config, async () => Response.json(body)),
            /DZEN_REMOTE_CAPABILITIES_UNVERIFIED/
        );
    }
    await assert.rejects(
        fetchDzenRemoteCapabilities(config, async () => new Response('secret', { status: 404 })),
        /DZEN_REMOTE_CAPABILITIES_UNVERIFIED/
    );
});

test('Dzen capability failures identify repair boundary without leaking response, URL or bearer', async () => {
    await assert.rejects(
        fetchDzenRemoteCapabilities({ ...config, endpoint: 'https://adapter.example.invalid/status' }, async () => {
            throw new Error('should not fetch');
        }),
        (error) => error.reason === 'ENDPOINT_UNSUPPORTED' && !error.message.includes('CANARY')
    );
    for (const status of [401, 403, 404, 503]) {
        await assert.rejects(
            fetchDzenRemoteCapabilities(config, async () => new Response('CANARY_DZEN_SECRET', { status })),
            (error) => error.reason === 'HTTP_STATUS' && error.httpStatus === status && !JSON.stringify(error).includes('CANARY')
        );
    }
    await assert.rejects(
        fetchDzenRemoteCapabilities(config, async () => { throw new Error('CANARY_DZEN_SECRET'); }),
        (error) => error.reason === 'NETWORK_ERROR' && !error.message.includes('CANARY')
    );
    await assert.rejects(
        fetchDzenRemoteCapabilities(config, async () => { throw new DOMException('CANARY_DZEN_SECRET', 'TimeoutError'); }),
        (error) => error.reason === 'TIMEOUT'
    );
    await assert.rejects(
        fetchDzenRemoteCapabilities(config, async () => new Response('CANARY_DZEN_SECRET')),
        (error) => error.reason === 'INVALID_JSON'
    );
    await assert.rejects(
        fetchDzenRemoteCapabilities(config, async () => Response.json({ ...baseReport, projectId: 72 })),
        (error) => error.reason === 'SCOPE_MISMATCH'
    );
    await assert.rejects(
        fetchDzenRemoteCapabilities(config, async () => Response.json({ ...baseReport, secret: 'CANARY_DZEN_SECRET' })),
        (error) => error.reason === 'INVALID_REPORT'
    );
});

test('Dzen capability tool is allowed for owner/publisher only and returns closed diagnostics without leaking secrets', async () => {
    assert.equal(isToolAllowedForProfile('owner', 'ba_get_dzen_remote_capabilities'), true);
    assert.equal(isToolAllowedForProfile('publisher', 'ba_get_dzen_remote_capabilities'), true);
    assert.equal(isToolAllowedForProfile('writer', 'ba_get_dzen_remote_capabilities'), false);
    assert.equal(isToolAllowedForProfile('editor', 'ba_get_dzen_remote_capabilities'), false);

    const capabilities = require('../../src/services/dzen_remote_capabilities.ts');
    const { registerDzenRemoteCapabilitiesTools } = require('../../src/mcp/tools/dzen_remote_capabilities_tools.ts');
    const original = capabilities.getDzenRemoteCapabilities;
    let execute;
    registerDzenRemoteCapabilitiesTools({
        registerTool(name, options, handler) {
            assert.equal(options.annotations.readOnlyHint, true);
            if (name === 'ba_get_dzen_remote_capabilities') execute = handler;
        },
    }, null);
    assert.equal(typeof execute, 'function');
    try {
        for (const failure of [
            new capabilities.DzenCapabilityFailure('HTTP_STATUS', 404),
            new Error('CANARY_DZEN_SECRET https://secret.invalid'),
        ]) {
            capabilities.getDzenRemoteCapabilities = async () => { throw failure; };
            const result = await execute({ projectId: 71, channelId: 116 });
            const serialized = JSON.stringify(result);
            assert.equal(result.isError, true);
            assert.ok(!serialized.includes('CANARY'));
            assert.ok(!serialized.includes('secret.invalid'));
            const body = JSON.parse(result.content[0].text);
            assert.equal(body.code, 'DZEN_REMOTE_CAPABILITIES_UNVERIFIED');
            assert.equal(body.publicationReady, false);
            assert.equal(body.nativeReadiness, 'NOT_CHECKED');
            assert.match(body.action, /Do not send/);
            assert.deepEqual(
                body.diagnostic,
                failure instanceof capabilities.DzenCapabilityFailure
                    ? { reason: 'HTTP_STATUS', httpStatus: 404 }
                    : { reason: 'CONFIGURATION_OR_AUTHORIZATION' }
            );
        }
    } finally {
        capabilities.getDzenRemoteCapabilities = original;
    }
});
