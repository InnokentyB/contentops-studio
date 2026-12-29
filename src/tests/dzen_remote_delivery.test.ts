import test from 'node:test';
import assert from 'node:assert/strict';
import {dzenTextHash} from '../services/dzen_verification_contract';
import {
    deliverDzenViaRemoteAdapter,
    extractNormalizedDzenAccountId,
    isDzenRemoteDeliveryReady,
    resolveDzenRemoteDeliveryConfig,
} from '../services/dzen_remote_delivery.client';

const VALID_ENV = {
    DZEN_DELIVERY_ENDPOINT: 'https://dzen-adapter.example.internal/deliver',
    DZEN_DELIVERY_BEARER_TOKEN: 'synthetic-dzen-token-secret-value-1234',
    DZEN_DELIVERY_INSTALLATION_ID: 'dzen-p10-prod-1',
    DZEN_DELIVERY_PROJECT_ID: '10',
    DZEN_DELIVERY_ACCOUNT_ID: '5f9b8c7d6e5f4a3b2c1d0e9f',
};

const DZEN_CHANNEL = {
    id: 116,
    config: { channel_id: '5f9b8c7d6e5f4a3b2c1d0e9f' },
};

test('resolveDzenRemoteDeliveryConfig requires all explicit env vars without hardcoded business IDs', () => {
    assert.ok(resolveDzenRemoteDeliveryConfig(VALID_ENV));
    assert.equal(resolveDzenRemoteDeliveryConfig({ ...VALID_ENV, DZEN_DELIVERY_PROJECT_ID: '' }), null);
    assert.equal(resolveDzenRemoteDeliveryConfig({ ...VALID_ENV, DZEN_DELIVERY_ACCOUNT_ID: '' }), null);
    assert.equal(resolveDzenRemoteDeliveryConfig({ ...VALID_ENV, DZEN_DELIVERY_ENDPOINT: 'http://insecure.example/deliver' }), null);
    assert.equal(resolveDzenRemoteDeliveryConfig({ ...VALID_ENV, DZEN_DELIVERY_ACCOUNT_ID: '../bad/id' }), null);
});

test('isDzenRemoteDeliveryReady enforces exact projectId and normalized channel_id scope', () => {
    assert.equal(extractNormalizedDzenAccountId(DZEN_CHANNEL.config), '5f9b8c7d6e5f4a3b2c1d0e9f');
    assert.equal(isDzenRemoteDeliveryReady(10, DZEN_CHANNEL.config, VALID_ENV), true);
    assert.equal(isDzenRemoteDeliveryReady(99, DZEN_CHANNEL.config, VALID_ENV), false);
    assert.equal(isDzenRemoteDeliveryReady(10, { channel_id: 'other-account-id' }, VALID_ENV), false);
    assert.equal(isDzenRemoteDeliveryReady(10, DZEN_CHANNEL.config, {}), false);
});

test('deliverDzenViaRemoteAdapter sends planner-delivery/1 article packet and validates Dzen receipt', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = '';
    const objectId = '674f1234abcd5678ef901234';
    const publicUrl = `https://dzen.ru/a/${Buffer.from(objectId,'hex').toString('base64url')}`;

    const fetchImpl: typeof fetch = async (input, init) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        capturedBody = String(init?.body ?? '');
        const parsed = JSON.parse(capturedBody);
        return new Response(JSON.stringify({
            state: 'custody_acknowledged',
            retryAllowed: false,
            receipt: {
                attemptId: parsed.binding.attemptId,
                generation: parsed.binding.generation,
                packageDigest: parsed.binding.packageDigest,
                objectId,
                publicUrl,
                publishedAt: '2026-12-02T23:10:00.000Z',
                verification:{protocol:'dzen-native-publication/1',accountId:parsed.binding.accountId,objectId,publicUrl,
                    titleSha256:dzenTextHash(parsed.payload.title),bodySha256:dzenTextHash(parsed.payload.text),mediaSha256:parsed.payload.imageSha256,
                    observedAt:'2026-12-02T23:10:00.000Z',timestampBasis:'confirmation_time',accountBasis:'native_public_author'},
            },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const result = await deliverDzenViaRemoteAdapter({
        projectId: 10,
        taskId: 1002,
        channel: DZEN_CHANNEL,
        placement: 'article',
        title: 'Test Dzen Article',
        text: 'Article body text',
        imageUrl: 'https://pub-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r2.dev/cover.png',
        imageSha256:'a'.repeat(64),
        idempotencyKey: 'dzen-test-key-1',
        revision: 3,
    }, { env: VALID_ENV, fetchImpl, nowMs: () => Date.parse('2026-12-02T23:10:00.000Z') });

    assert.equal(capturedUrl, VALID_ENV.DZEN_DELIVERY_ENDPOINT);
    assert.equal(capturedHeaders.authorization, `Bearer ${VALID_ENV.DZEN_DELIVERY_BEARER_TOKEN}`);
    const sent = JSON.parse(capturedBody);
    assert.equal(sent.protocol, 'planner-delivery/1');
    assert.equal(sent.operation, 'deliver_verified');
    assert.equal(sent.binding.provider, 'dzen');
    assert.equal(sent.binding.accountId, VALID_ENV.DZEN_DELIVERY_ACCOUNT_ID);
    assert.equal(sent.payload.placement, 'article');
    assert.equal(sent.payload.title, 'Test Dzen Article');
    assert.equal(sent.payload.text, 'Article body text');
    assert.equal(result.adapter, 'dzen');
    assert.equal(result.deliveryMethod, 'dzen_remote_adapter');
    assert.equal(result.publishedLink, publicUrl);
    assert.equal(result.metrics.dzen_object_id, objectId);
});

test('deliverDzenViaRemoteAdapter enforces 65536-byte Dzen envelope ceiling before network call', async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
        called = true;
        return new Response('{}', { status: 200 });
    };
    await assert.rejects(
        deliverDzenViaRemoteAdapter({
            projectId: 10,
            taskId: 1002,
            channel: DZEN_CHANNEL,
            placement: 'post',
            text: 'Я'.repeat(35000),
            idempotencyKey: 'dzen-oversize-key',
        }, { env: VALID_ENV, fetchImpl }),
        /DZEN_REMOTE_DELIVERY_SIZE_EXCEEDED/,
    );
    assert.equal(called, false);
});

test('deliverDzenViaRemoteAdapter distinguishes failed_before_submit and fails closed on 401/bad-receipt without leaking token', async () => {
    await assert.rejects(
        deliverDzenViaRemoteAdapter({
            projectId: 10,
            taskId: 1002,
            channel: DZEN_CHANNEL,
            placement: 'post',
            text: 'Short Dzen post',
            idempotencyKey: 'dzen-login-key',
        }, {
            env: VALID_ENV,
            fetchImpl: async () => new Response(JSON.stringify({
                state: 'failed_before_submit',
                reason: 'RPD_LOGIN_REQUIRED',
                retryAllowed: true,
            }), { status: 502 }),
        }),
        /\[DZEN_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:RPD_LOGIN_REQUIRED\]/,
    );

    await assert.rejects(
        deliverDzenViaRemoteAdapter({
            projectId: 10,
            taskId: 1002,
            channel: DZEN_CHANNEL,
            placement: 'post',
            text: 'Short Dzen post',
            idempotencyKey: 'dzen-unauth-key',
        }, {
            env: VALID_ENV,
            fetchImpl: async () => new Response(JSON.stringify({ code: 'RPD_UNAUTHORIZED' }), { status: 401 }),
        }),
        (err: unknown) => err instanceof Error
            && /DZEN_REMOTE_DELIVERY_UNAUTHORIZED/.test(err.message)
            && !err.message.includes(VALID_ENV.DZEN_DELIVERY_BEARER_TOKEN),
    );

    await assert.rejects(
        deliverDzenViaRemoteAdapter({
            projectId: 10,
            taskId: 1002,
            channel: DZEN_CHANNEL,
            placement: 'post',
            text: 'Short Dzen post',
            idempotencyKey: 'dzen-bad-receipt-key',
        }, {
            env: VALID_ENV,
            fetchImpl: async () => new Response(JSON.stringify({
                state: 'custody_acknowledged',
                receipt: { objectId: 'abc123', publicUrl: 'https://evil.example/a/abc123' },
            }), { status: 200 }),
        }),
        /DZEN_REMOTE_(?:DELIVERY_RECEIPT_INVALID|VERIFICATION_REQUIRED)/,
    );
});
