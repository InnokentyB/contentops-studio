import test, { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import okService from '../services/ok.service';
import habrService from '../services/habr.service';
import vcService from '../services/vc.service';
import dzenService, { isDzenPublishedUrl } from '../services/dzen.service';
import {
    classifyDzenStudioLocation,
    extractDzenStudioPublications,
    classifyDzenImageUploadOutcome,
    parseBrowserCookieHeader,
    DZEN_EDITOR_SELECTORS,
    typeDzenContentEditableText
} from '../services/puppeteer_publisher.service';
import {
    classifyDzenPublicationOutcome,
    clickDzenPublicationConfirm,
    extractPublicDzenUrlsFromPayload
} from '../services/puppeteer/dzen_publication_outcome';
import type { Page } from 'puppeteer';

test('Dzen cookie parser accepts a copied Cookie request header', () => {
    assert.deepEqual(
        parseBrowserCookieHeader('Cookie: Session_id=abc123; yandexuid=xyz', '.yandex.ru'),
        [
            { name: 'Session_id', value: 'abc123', domain: '.yandex.ru', path: '/', secure: true },
            { name: 'yandexuid', value: 'xyz', domain: '.yandex.ru', path: '/', secure: true }
        ]
    );
});

test('Dzen cookie parser reports malformed copied fields before CDP', () => {
    assert.throws(
        () => parseBrowserCookieHeader('Cookie: valid=one; bad name=two', 'dzen.ru'),
        /Invalid cookie name "bad name"/
    );
});

test('Dzen cookie parser accepts a browser JSON export without duplicating domains', () => {
    const exported = JSON.stringify([
        { name: 'dzen_sess_id', value: 'secret', domain: '.dzen.ru', httpOnly: true, secure: true },
        { name: 'empty-is-valid', value: '', domain: 'dzen.ru', secure: false },
        { name: 'foreign', value: 'skip', domain: '.example.com', secure: true }
    ]);
    assert.deepEqual(parseBrowserCookieHeader(exported, 'dzen.ru'), [
        { name: 'dzen_sess_id', value: 'secret', domain: '.dzen.ru', path: '/', secure: true },
        { name: 'empty-is-valid', value: '', domain: 'dzen.ru', path: '/', secure: true }
    ]);
    assert.deepEqual(parseBrowserCookieHeader(exported, '.dzen.ru'), []);
});
import puppeteerPublisherService from '../services/puppeteer_publisher.service';
import publicationAdapterService from '../services/publication_adapter.service';

test('Medium manual handoff includes featured-image and focal-point checks', () => {
    const checklist = publicationAdapterService.buildManualChecklist({
        channel: 'medium',
        parameters: {}
    } as any, { accountRef: 'innokenty_medium' });

    assert.ok(checklist.includes('Upload the approved image into the Medium article before opening the publish menu.'));
    assert.ok(checklist.includes('Set the uploaded image as the featured image and keep its focal point inside the approved safe area.'));
});

test('Odnoklassniki signature helper handles request parameters correctly', () => {
    // Access private calculateSig via bracket syntax
    const serviceInstance = okService as unknown as {
        calculateSig(params: Record<string, string>, accessToken: string, appSecret: string): string;
    };

    const params: Record<string, string> = {
        application_key: 'CBA12345',
        method: 'mediatopic.post',
        gid: '987654'
    };
    const accessToken = 'token_abc';
    const appSecret = 'secret_xyz';

    // Calculate signature using okService
    const sig = serviceInstance.calculateSig(params, accessToken, appSecret);

    assert.ok(sig);
    assert.equal(sig.length, 32); // MD5 is 32 characters hex
    // Ensure lowercase format
    assert.equal(sig, sig.toLowerCase());
});

test('HabrService fails closed without cookies or a verified webhook', async () => {
    const config = {
        api_token: 'habr_api_key',
        hub_ids: ['dev', 'pm']
    };

    await assert.rejects(
        () => habrService.publishPost(config, 'Тестовый текст хабр', undefined, 'Тестовая статья'),
        /\[HABR_CONNECTOR_UNAVAILABLE\]/
    );
});

test('HabrService accepts verified HTTPS webhook URL and rejects mock or missing URLs', async (t: TestContext) => {
    let mode: 'valid' | 'mock' | 'missing' | 'fail' = 'valid';
    t.mock.method(globalThis, 'fetch', async () => {
        if (mode === 'fail') {
            return { ok: false, status: 502, text: async () => 'Bad Gateway' } as Response;
        }
        return {
            ok: true,
            json: async () => (
                mode === 'valid'
                    ? { url: 'https://habr.com/ru/articles/123456/' }
                    : mode === 'mock'
                        ? { url: 'https://habr.com/ru/post/mock-123/' }
                        : {}
            )
        } as Response;
    });

    const config = { webhook_url: 'https://hooks.example.com/habr' };
    assert.equal(
        await habrService.publishPost(config, 'Body', undefined, 'Title'),
        'https://habr.com/ru/articles/123456/'
    );

    mode = 'mock';
    await assert.rejects(
        () => habrService.publishPost(config, 'Body', undefined, 'Title'),
        /\[HABR_PUBLICATION_URL_MISSING\]/
    );

    mode = 'missing';
    await assert.rejects(
        () => habrService.publishPost(config, 'Body', undefined, 'Title'),
        /\[HABR_PUBLICATION_URL_MISSING\]/
    );

    mode = 'fail';
    await assert.rejects(
        () => habrService.publishPost(config, 'Body', undefined, 'Title'),
        /\[HABR_WEBHOOK_FAILED\]/
    );
});

test('VCService fails closed when credentials and webhook are not provided', async () => {
    await assert.rejects(
        () => vcService.publishPost({}, 'Тестовый текст VC', undefined, 'Тестовая статья VC'),
        /\[VC_CONNECTOR_UNAVAILABLE\]/
    );
});

test('VCService accepts verified HTTPS webhook URL and rejects mock or failing responses', async (t: TestContext) => {
    let mode: 'valid' | 'mock' | 'fail' = 'valid';
    t.mock.method(globalThis, 'fetch', async () => {
        if (mode === 'fail') {
            return { ok: false, status: 500, text: async () => 'Server Error' } as Response;
        }
        return {
            ok: true,
            json: async () => (
                mode === 'valid'
                    ? { published_url: 'https://vc.ru/services/999-test' }
                    : { url: 'https://vc.ru/mock-123' }
            )
        } as Response;
    });

    const config = { webhook_url: 'https://hooks.example.com/vc' };
    assert.equal(
        await vcService.publishPost(config, 'Body', undefined, 'Title'),
        'https://vc.ru/services/999-test'
    );

    mode = 'mock';
    await assert.rejects(
        () => vcService.publishPost(config, 'Body', undefined, 'Title'),
        /\[VC_PUBLICATION_URL_MISSING\]/
    );

    mode = 'fail';
    await assert.rejects(
        () => vcService.publishPost(config, 'Body', undefined, 'Title'),
        /\[VC_WEBHOOK_FAILED\]/
    );
});

test('VCService successfully publishes to Osnova API and validates User-Agent', async (t: TestContext) => {
    let capturedUrl: string | URL = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: string = '';

    t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
        capturedUrl = url;
        capturedHeaders = (init?.headers || {}) as Record<string, string>;
        capturedBody = String(init?.body || '');
        return {
            ok: true,
            json: async () => ({
                result: {
                    id: 99999,
                    url: 'https://vc.ru/published-real-123'
                }
            })
        } as Response;
    });

    const config = {
        access_token: 'valid_vc_token',
        subsite_id: 'sub_123'
    };

    const publishedUrl = await vcService.publishPost(config, 'Тестовый текст VC', undefined, 'Тестовая статья VC');

    assert.equal(publishedUrl, 'https://vc.ru/published-real-123');
    assert.equal(capturedUrl, 'https://api.vc.ru/v1.9/entry/create');
    assert.equal(capturedHeaders['X-Device-Token'], 'valid_vc_token');
    assert.equal(capturedHeaders['User-Agent'], 'contentops-studio-app/1.0.0 (Desktop; macOS/15.0; ru; 1920x1080)');
    assert.ok(capturedBody.includes('title=%D0%A2%D0%B5%D1%81%D1%82%D0%BE%D0%B2%D0%B0%D1%8F+%D1%81%D1%82%D0%B0%D1%82%D1%8C%D1%8F+VC'));
});

test('VCService throws error when Osnova API request fails', async (t: TestContext) => {
    t.mock.method(globalThis, 'fetch', async () => {
        return {
            ok: false,
            status: 400,
            text: async () => 'Bad Request'
        } as Response;
    });

    const config = {
        access_token: 'invalid_vc_token',
        subsite_id: 'sub_123'
    };

    await assert.rejects(
        async () => {
            await vcService.publishPost(config, 'Тестовый текст VC', undefined, 'Тестовая статья VC');
        },
        /Osnova API request failed with status 400: Bad Request/
    );
});

test('DzenService refuses to publish without an authenticated browser session', async () => {
    const config = {
        channel_id: 'dzen_channel_123'
    };

    await assert.rejects(
        () => dzenService.publishPost(config, 'Тестовый текст Дзен', undefined, 'Дзен статья'),
        /authenticated Dzen session/i
    );
});

test('Dzen permalink validation rejects editor and fabricated URLs', () => {
    assert.equal(isDzenPublishedUrl('https://dzen.ru/studio/editor/create/article'), false);
    assert.equal(isDzenPublishedUrl('https://dzen.ru/media/mock-123'), false);
    assert.equal(isDzenPublishedUrl('https://example.com/a/real-looking-id'), false);
    assert.equal(isDzenPublishedUrl('https://dzen.ru/a/ZkExampleSlug'), true);
    assert.equal(isDzenPublishedUrl('https://dzen.ru/media/id/123456/example'), true);
});

test('Dzen connection checks the current channel publications workspace', () => {
    const publisher = puppeteerPublisherService as any;
    assert.equal(
        publisher.dzenChannelEditorUrl({ cookies: 'x=1', channel_id: '6a8029aba055ec36033bf81c' }),
        'https://dzen.ru/profile/editor/id/6a8029aba055ec36033bf81c/publications'
    );
    assert.equal(
        publisher.dzenChannelEditorUrl({ cookies: 'x=1', channel_url: 'https://dzen.ru/id/6a8029aba055ec36033bf81c' }),
        'https://dzen.ru/profile/editor/id/6a8029aba055ec36033bf81c/publications'
    );
});

test('Dzen connection distinguishes Studio from an expired-session public redirect', () => {
    assert.equal(
        classifyDzenStudioLocation('https://dzen.ru/profile/editor/id/channel-1/publications'),
        'studio'
    );
    assert.equal(classifyDzenStudioLocation('https://dzen.ru/id/channel-1'), 'public_channel');
    assert.equal(
        classifyDzenStudioLocation('https://passport.yandex.ru/auth?retpath=https%3A%2F%2Fdzen.ru'),
        'authentication'
    );
});

test('Dzen editor automation uses the current studio entrypoint and semantic Draft.js fields', () => {
    assert.equal(DZEN_EDITOR_SELECTORS.addPublication, '[data-testid="add-publication-button"]');
    assert.match(DZEN_EDITOR_SELECTORS.articleMenuItem, /Написать статью/);
    assert.match(DZEN_EDITOR_SELECTORS.articleTitle, /role="textbox".*:has\(h1/);
    assert.match(DZEN_EDITOR_SELECTORS.articleBody, /role="textbox".*zen-editor-block/);
    assert.equal(DZEN_EDITOR_SELECTORS.imageInsertIconFragment, 'add_gallery');
    assert.match(DZEN_EDITOR_SELECTORS.helpClose, /help-popup/);
    assert.equal(DZEN_EDITOR_SELECTORS.articlePublish, '[data-testid="article-publish-btn"]');
    assert.equal(DZEN_EDITOR_SELECTORS.publicationConfirm, '[data-testid="publish-btn"]');
});

test('Dzen Draft.js input uses native element typing without document selection', async () => {
    const calls: any[] = [];
    const element = {
        focus: async () => calls.push(['focus']),
        type: async (...args: any[]) => calls.push(['type', ...args])
    };

    await typeDzenContentEditableText(element, 'Scoped text');
    assert.deepEqual(calls, [
        ['focus'],
        ['type', 'Scoped text', { delay: 1 }]
    ]);
    assert.equal(calls.some((call) => call.includes('execCommand') || call.includes('selectAll')), false);
});

test('Dzen publication outcome confirms the canonical permalink returned by the provider', () => {
    const providerUrls = extractPublicDzenUrlsFromPayload({
        result: {
            publication: {
                commonUrl: '/a/ZkNewArticle?utm_source=studio',
                editorUrl: '/profile/editor/id/channel/publication/edit'
            }
        }
    });

    assert.deepEqual(providerUrls, ['https://dzen.ru/a/ZkNewArticle']);
    assert.deepEqual(classifyDzenPublicationOutcome({
        currentUrl: 'https://dzen.ru/profile/editor/id/channel/publications',
        linkedUrls: [],
        providerUrls,
        previousUrls: [],
        errorMessages: [],
        confirmationVisible: false
    }), {
        kind: 'published',
        permalink: 'https://dzen.ru/a/ZkNewArticle'
    });
});

test('Dzen final submit uses a trusted Puppeteer click on the visible enabled control', async () => {
    const calls: string[] = [];
    const page = {
        waitForSelector: async () => ({
            evaluate: async () => ({ disabled: false, ariaDisabled: false }),
            click: async () => { calls.push('click'); }
        })
    } as unknown as Page;

    await clickDzenPublicationConfirm(page, '[data-testid="publish-btn"]');
    assert.deepEqual(calls, ['click']);
});

test('Dzen publication outcome reports a visible provider rejection without inventing a permalink', () => {
    assert.deepEqual(classifyDzenPublicationOutcome({
        currentUrl: 'https://dzen.ru/profile/editor/id/channel/post/edit',
        linkedUrls: [],
        providerUrls: [],
        previousUrls: [],
        errorMessages: ['Не удалось опубликовать. Исправьте ошибки и попробуйте снова.'],
        confirmationVisible: true
    }), {
        kind: 'rejected',
        message: 'Не удалось опубликовать. Исправьте ошибки и попробуйте снова.'
    });
});

test('Dzen publication outcome stays uncertain when the modal closes without provider identity', () => {
    assert.deepEqual(classifyDzenPublicationOutcome({
        currentUrl: 'https://dzen.ru/profile/editor/id/channel/publications',
        linkedUrls: ['https://dzen.ru/a/ExistingArticle'],
        providerUrls: [],
        previousUrls: ['https://dzen.ru/a/ExistingArticle'],
        errorMessages: [],
        confirmationVisible: false
    }), {
        kind: 'uncertain',
        reason: 'Dzen closed the publication dialog without returning a new public permalink.'
    });
});

test('Dzen Studio readback extracts canonical title identity and fails closed on missing titles', () => {
    assert.deepEqual(extractDzenStudioPublications({ publications: [{
        id: 'provider-992', title: 'Exact accepted title', commonUrl: '/a/provider-992?from=studio'
    }] }), {
        publications: [{
            provider_object_id: 'provider-992',
            title: 'Exact accepted title',
            public_url: 'https://dzen.ru/a/provider-992',
            published_at: null,
            state: 'unknown'
        }],
        title_readback_complete: true,
        publication_timestamp_readback_complete: false,
        state_readback_complete: false,
        coverage_complete: false
    });
    assert.equal(extractDzenStudioPublications({ publications: [{
        id: 'provider-without-readable-title', commonUrl: '/a/provider-without-readable-title'
    }] })?.title_readback_complete, false);
});

test('Dzen Studio readback extracts authoritative publishTime from the observed #992 payload', () => {
    assert.deepEqual(extractDzenStudioPublications({ publications: [{
        isPublished: true,
        status: 'published',
        id: '6abea4a2978ea5735f7d2938',
        addTime: 1790878915809,
        publishTime: 1790878915809,
        content: {
            type: 'article',
            preview: {
                title: 'Почему набор AI-чатов не становится операционной системой',
                snippet: ''
            }
        },
        titleForUrl: 'pochemu-nabor-aichatov-ne-stanovitsia-operacionnoi-sistemoi',
        commonUrl: '/a/ar6kopeOpXNffSk4'
    }] }), {
        publications: [{
            provider_object_id: '6abea4a2978ea5735f7d2938',
            title: 'Почему набор AI-чатов не становится операционной системой',
            public_url: 'https://dzen.ru/a/ar6kopeOpXNffSk4',
            published_at: '2026-10-01T18:21:55.809Z',
            state: 'published'
        }],
        title_readback_complete: true,
        publication_timestamp_readback_complete: true,
        state_readback_complete: true,
        coverage_complete: false
    });

    assert.equal(extractDzenStudioPublications({ publications: [{
        id: 'provider-with-slug-only',
        content: { preview: { title: '   ' } },
        titleForUrl: 'not-authoritative-readable-title',
        commonUrl: '/a/provider-with-slug-only'
    }] })?.title_readback_complete, false);

    assert.equal(extractDzenStudioPublications({ publications: [{
        isPublished: true, status: 'published', publishTime: '1790878915809',
        id: 'provider-with-untyped-time', content: { preview: { title: 'Title' } },
        commonUrl: '/a/provider-with-untyped-time'
    }] })?.publications[0].published_at, null);
});

test('Dzen Studio reconciliation exposes provider state and never claims complete coverage without evidence', () => {
    const incomplete = extractDzenStudioPublications({ publications: [{
        id: 'draft-1', status: 'draft', isPublished: false,
        content: { preview: { title: 'Exact title' } }
    }] });
    assert.equal(incomplete?.publications[0].state, 'draft');
    assert.equal(incomplete?.state_readback_complete, true);
    assert.equal(incomplete?.coverage_complete, false);

    const complete = extractDzenStudioPublications({ publications: [], hasMore: false });
    assert.equal(complete?.coverage_complete, true);
});

test('Dzen image upload blocks publication on the observed provider rejection', () => {
    assert.deepEqual(classifyDzenImageUploadOutcome({
        responseStatus: 200,
        insertedImage: false,
        pageText: 'Не удалось загрузить изображение\nЗагружено с ошибкой.'
    }), {
        kind: 'rejected',
        message: 'Не удалось загрузить изображение'
    });
    assert.deepEqual(classifyDzenImageUploadOutcome({
        responseStatus: 200,
        insertedImage: false,
        pageText: 'Редактор статьи'
    }), {
        kind: 'uncertain',
        reason: 'Dzen accepted the upload request but did not render the image in the article.'
    });
    assert.deepEqual(classifyDzenImageUploadOutcome({
        responseStatus: 200,
        insertedImage: true,
        pageText: 'Редактор статьи'
    }), { kind: 'uploaded' });
});

test('publicationAdapterService requires real credentials for Habr, VC, DEV.to and Dzen direct execution', () => {
    const okAccount = { platform: 'ok' };
    const unconfiguredHabrAccount = { platform: 'habr_article' };
    const webhookHabrAccount = { platform: 'habr_article', webhook_url: 'https://hooks.example.com/habr' };
    const cookieHabrAccount = { platform: 'habr_article', cookies_encrypted: 'enc:v1:test' };
    const unconfiguredVcAccount = { platform: 'vc_article' };
    const tokenVcAccount = { platform: 'vc_article', access_token: 'tok', subsite_id: 'sub' };
    const webhookVcAccount = { platform: 'vc_article', webhook_url: 'https://hooks.example.com/vc' };
    const unconfiguredDevtoAccount = { platform: 'devto' };
    const configuredDevtoAccount = { platform: 'devto', api_key_encrypted: 'enc:v1:test' };
    const dzenAccount = { platform: 'dzen', cookies_encrypted: 'enc:v1:test' };
    const unconfiguredDzenAccount = { platform: 'dzen' };

    assert.equal(publicationAdapterService.supportsDirectExecution(okAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(unconfiguredHabrAccount), false);
    assert.equal(publicationAdapterService.supportsDirectExecution(webhookHabrAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(cookieHabrAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(unconfiguredVcAccount), false);
    assert.equal(publicationAdapterService.supportsDirectExecution(tokenVcAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(webhookVcAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(unconfiguredDevtoAccount), false);
    assert.equal(publicationAdapterService.supportsDirectExecution(configuredDevtoAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(dzenAccount), true);
    assert.equal(publicationAdapterService.supportsDirectExecution(unconfiguredDzenAccount), false);
});

test('VK direct execution is available only with a provider target and publish credential', () => {
    assert.equal(publicationAdapterService.supportsDirectExecution({ platform: 'vk' }), false);
    assert.equal(publicationAdapterService.supportsDirectExecution({ platform: 'vk', vk_id: '-123' }), false);
    assert.equal(publicationAdapterService.supportsDirectExecution({
        platform: 'vk',
        vk_id: '-123',
        publish_access_token: 'token'
    }), true);
});

test('personal LinkedIn is browser-assisted unless an API transport is explicitly configured', () => {
    const personal = { platform: 'linkedin', type: 'personal', linkedin_urn: 'urn:li:person:test', access_token: 'token' };
    assert.equal(publicationAdapterService.supportsDirectExecution(personal), false);
    assert.equal(publicationAdapterService.inferExecutionMode(personal, {
        id: 'personal-linkedin', channel: 'linkedin', action_type: 'publish_post', human_review: false
    }), 'manual');
    const config = publicationAdapterService.buildAdapterConfig('personal_linkedin', personal, []);
    assert.equal(config.capability_flags.api_publish, false);
    assert.equal(config.capability_flags.browser_publish, true);
    assert.equal(config.workflow_mode, 'browser_required');
    assert.deepEqual(config.execution_modes, ['manual']);

    assert.equal(publicationAdapterService.supportsDirectExecution({
        ...personal, connector_mode: 'linkedin_api'
    }), true);
});

test('configured Dzen channels prefer connector auto when workflow mode is not explicitly overridden', () => {
    assert.equal(publicationAdapterService.prefersAutomaticExecution({ platform: 'dzen', cookies_encrypted: 'enc:v1:test' }), true);
    assert.equal(publicationAdapterService.prefersAutomaticExecution({ platform: 'dzen', cookies_encrypted: 'enc:v1:test', workflow_mode: 'approval_required' }), false);
    assert.equal(publicationAdapterService.prefersAutomaticExecution({ platform: 'dzen' }), false);
});

test('standard Telegram channels prefer MTProto while explicit manual workflows stay manual', () => {
    assert.equal(publicationAdapterService.prefersAutomaticExecution({
        platform: 'telegram',
        workflow_mode: 'standard'
    }), true);
    assert.equal(publicationAdapterService.prefersAutomaticExecution({
        platform: 'telegram',
        workflow_mode: 'approval_required'
    }), false);
    assert.equal(publicationAdapterService.prefersAutomaticExecution({
        platform: 'telegram',
        workflow_mode: 'manual_handoff'
    }), false);
});
