import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'crypto';
import { isToolAllowedForProfile } from '../mcp/capabilities';
const STORY_SEQUENCE_BODY = `1/3
Текст принят. Время прошло. Ссылки нет.

2/3
Четыре состояния вместо одного «готово»

3/3
Читать разбор: https://t.me/spherical_analyst/1279`;

process.env.TELEGRAM_BOT_TOKEN ||= 'test:telegram-task-publication';
process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_KEY ||= 'test-supabase-key';
const { TelegramTaskPublicationService } = require('../services/telegram_task_publication.service');

function approvedTask(overrides: Record<string, any> = {}) {
    return {
        id: 779,
        project_id: 10,
        status: 'ready_for_execution',
        publication_mode: 'connector_auto',
        type: 'tg_post',
        draft_text: '  Accepted publication text  ',
        content_revision: 2,
        accepted_revision: 2,
        text_state: 'accepted',
        visual_state: 'APPROVED',
        selected_asset_id: 8,
        quality_report: {},
        metrics: {},
        published_link: null,
        telegram_message_id: null,
        channel: {
            id: 111,
            type: 'telegram',
            name: 'analystcraft',
            config: { telegram_channel_id: '-100123', channel_username: 'analystcraft' }
        },
        selected_asset: {
            id: 8,
            status: 'approved',
            content_revision: 2,
            file_url: ' https://cdn.example/approved.png ',
            alt_text: 'Approved visual'
        },
        publication_fact: {
            id: 40,
            outcome: 'blocked',
            public_url: null,
            provider_object_id: null
        },
        ...overrides
    };
}

function harness(task = approvedTask(), options: { cached?: any; providerError?: Error; changeModeBeforeClaim?: string; releaseEvent?: any } = {}) {
    const calls = {
        provider: [] as any[],
        updates: [] as any[],
        claimWhere: [] as any[],
        events: [] as any[],
        facts: [] as any[]
    };
    let currentTask = { ...task };
    const workflowEvent = {
        findUnique: async () => options.cached || null,
        findFirst: async () => options.releaseEvent || null,
        create: async ({ data }: any) => {
            calls.events.push(data);
            return data;
        }
    };
    const contentItem = {
        findFirst: async () => currentTask,
        findUnique: async () => currentTask,
        updateMany: async ({ where, data }: any) => {
            calls.claimWhere.push(where);
            if (options.changeModeBeforeClaim) currentTask.publication_mode = options.changeModeBeforeClaim;
            if (where?.status?.in && !where.status.in.includes(currentTask.status)) return { count: 0 };
            if (where?.publication_mode !== currentTask.publication_mode) return { count: 0 };
            calls.updates.push(data);
            currentTask = { ...currentTask, ...data };
            return { count: 1 };
        },
        update: async ({ data }: any) => {
            calls.updates.push(data);
            currentTask = { ...currentTask, ...data };
            return currentTask;
        }
    };
    const prisma = {
        workflowEvent,
        contentItem,
        projectMember: { findFirst: async () => ({ user_id: 2 }) },
        $transaction: async (callback: any) => callback({ workflowEvent, contentItem })
    };
    const publisher = {
        publishTelegramTaskMtproto: async (payload: any) => {
            calls.provider.push(payload);
            if (options.providerError) throw options.providerError;
            return {
                adapter: 'telegram',
                deliveryMethod: 'mtproto',
                publishedLink: 'https://t.me/analystcraft/779',
                metrics: { telegram_message_id: 779 }
            };
        },
        publishTelegramPersonalStoryMtproto: async (payload: any) => {
            calls.provider.push(payload);
            if (options.providerError) throw options.providerError;
            return {
                adapter: 'telegram_story', deliveryMethod: 'mtproto_personal_story',
                publishedLink: 'https://t.me/i/s/42', evidenceRef: 'https://t.me/i/s/42',
                metrics: { telegram_story_id: 42 }
            };
        },
        publishTelegramPersonalStorySequenceMtproto: async (payload: any) => {
            calls.provider.push(payload);
            if (options.providerError) throw options.providerError;
            return {
                adapter: 'telegram_story_sequence', deliveryMethod: 'mtproto_personal_story_sequence',
                publishedLink: 'https://t.me/i/s/44', evidenceRef: 'https://t.me/i/s/44',
                metrics: { telegram_story_ids: [42, 43, 44], telegram_story_links: [
                    'https://t.me/i/s/42', 'https://t.me/i/s/43', 'https://t.me/i/s/44'
                ] }
            };
        },
        publishVkPersonalStory: async () => { throw new Error('Unexpected VK story call'); },
        publishVkTask: async () => { throw new Error('Unexpected VK call'); }
    };
    const facts = {
        record: async (args: any) => {
            calls.facts.push(args);
            return { publication_fact: { outcome: 'published', public_url: args.publicUrl } };
        }
    };
    return {
        service: new TelegramTaskPublicationService({ prisma, publisher, publicationFacts: facts }),
        calls
    };
}

function task1100Frame(id: number, frameIndex: number, sha256: string) {
    return {
        id, project_id: 10, content_item_id: 1100, decision_id: 304,
        content_revision: 4, placement: 'story', status: 'approved',
        file_url: `https://cdn.example/task1100-frame-${frameIndex}.jpg`,
        provenance: {
            sequence_key: 'p10-task1100-story-r4', frame_count: 3, frame_index: frameIndex,
            body_sha256: '0b8962ebc8d9b36e793e887149617b0fac3cc21ba6400f6da94c49c1e26125a1',
            planner_storage: { managed: true, mime_type: 'image/jpeg', width: 1080, height: 1920, sha256 },
            ...(frameIndex === 3 ? { native_link_sticker: {
                required: true, must_be_native_clickable: true, label: 'Читать разбор',
                url: 'https://t.me/spherical_analyst/1279',
                placement: { center_x_px: 540, center_y_px: 1495, width_px: 480, height_px: 110 }
            } } : {})
        }
    };
}

function task1100() {
    const frames = [
        task1100Frame(153, 1, '6033ef06d5a0f463109a09046457fb12c7ab3b284f8c9f6de57aa63a877e4754'),
        task1100Frame(154, 2, 'a33c851994f7a63a946aea17dae7de75d930f1c764f09ad884bac17247e37a13'),
        task1100Frame(155, 3, 'c34a7b109d01392029b6186ee82b48dba39623a85b5e1ee4be23bffbda038fbf')
    ];
    return approvedTask({
        id: 1100, channel_id: 108, type: 'publication', visual_placement: 'story',
        visual_decision_version: 4,
        publication_mode: 'owner_released', status: 'ready_for_execution',
        draft_text: STORY_SEQUENCE_BODY,
        content_revision: 4, accepted_revision: 4,
        schedule_at: new Date('2026-10-11T23:59:59.000Z'), selected_asset_id: 155,
        selected_asset: frames[2], image_assets: frames, publication_fact: null
    });
}

test('Planner capability exposes task-native Telegram publication but not raw direct publication', () => {
    assert.equal(isToolAllowedForProfile('planner', 'ba_publish_publication_task'), true);
    assert.equal(isToolAllowedForProfile('planner', 'ba_publish_direct'), false);
});

test('dry-run resolves accepted text and the approved durable asset without a provider call', async () => {
    const { service, calls } = harness();
    const result = await service.execute({ projectId: 10, taskId: 779, dryRun: true });

    assert.deepEqual(result.payload_preview, {
        text: 'Accepted publication text',
        image_url: 'https://cdn.example/approved.png',
        has_image: true
    });
    assert.equal(result.delivery, 'mtproto');
    assert.equal(result.route_executable, true);
    assert.equal(calls.provider.length, 0);
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.facts.length, 0);
});

test('approval-required task cannot preview executable route, claim or send to provider', async () => {
    const { service, calls } = harness(approvedTask({ publication_mode: 'approval_required' }));
    await assert.rejects(service.execute({ projectId: 10, taskId: 779, dryRun: true }), /OWNER_RELEASE_REQUIRED/);
    await assert.rejects(service.execute({ projectId: 10, taskId: 779,
        idempotencyKey: 'approval-required-must-not-publish' }), /OWNER_RELEASE_REQUIRED/);
    assert.equal(calls.provider.length, 0);
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.events.length, 0);
    assert.equal(calls.facts.length, 0);
});

test('owner-released Telegram task requires exact audit proof before preview or live send', async () => {
    const schedule = new Date('2026-09-21T11:00:00.000Z');
    const task = approvedTask({ publication_mode: 'owner_released', channel_id: 111,
        schedule_at: schedule, publication_fact: null });
    const withoutProof = harness(task);
    await assert.rejects(withoutProof.service.execute({ projectId: 10, taskId: 779, dryRun: true }), /OWNER_RELEASE_PROOF_MISMATCH/);
    assert.equal(withoutProof.calls.provider.length, 0);
    const proof = { after_state: { task_id: 779, channel_id: 111,
        content_revision: 2, accepted_revision: 2, schedule_at: schedule.toISOString(),
        body_sha256: createHash('sha256').update(task.draft_text).digest('hex'),
        publication_mode: 'owner_released' } };
    const { service, calls } = harness(task, { releaseEvent: proof });
    const preview = await service.execute({ projectId: 10, taskId: 779, dryRun: true });
    assert.equal(preview.route_executable, true);
    assert.equal(calls.provider.length, 0);
    const result = await service.execute({ projectId: 10, taskId: 779,
        idempotencyKey: 'owner-released-779' });
    assert.equal(result.mode, 'published');
    assert.equal(calls.provider.length, 1);
    assert.equal(calls.claimWhere[0].publication_mode, 'owner_released');
    assert.equal(calls.updates[0].publication_mode, 'owner_released');
    assert.equal(calls.updates[calls.updates.length - 1]?.publication_mode, 'owner_released');
    const stale = harness({ ...task, draft_text: `${task.draft_text} changed` }, { releaseEvent: proof });
    await assert.rejects(stale.service.execute({ projectId: 10, taskId: 779, dryRun: true }), /OWNER_RELEASE_PROOF_MISMATCH/);
    assert.equal(stale.calls.provider.length, 0);
});

test('atomic claim rejects a concurrent change to approval-required before provider dispatch', async () => {
    const { service, calls } = harness(approvedTask(), { changeModeBeforeClaim: 'approval_required' });
    await assert.rejects(service.execute({ projectId: 10, taskId: 779,
        idempotencyKey: 'claim-mode-race' }), /PUBLICATION_STATE_CHANGED/);
    assert.equal(calls.claimWhere[0].publication_mode, 'connector_auto');
    assert.equal(calls.provider.length, 0);
    assert.equal(calls.facts.length, 0);
    assert.equal(calls.events.length, 0);
});

test('dry-run validates a browser-only channel without dispatch', async () => {
    const task = approvedTask({
        id: 865,
        channel: { id: 116, type: 'dzen', name: 'analystcraft_dzen', config: {} }
    });
    const { service, calls } = harness(task);
    const result = await service.execute({ projectId: 10, taskId: 865, dryRun: true });

    assert.equal(result.delivery, 'validated_handoff');
    assert.equal(result.direct_execution_supported, false);
    assert.equal(result.payload_preview.image_url, 'https://cdn.example/approved.png');
    assert.equal(calls.provider.length, 0);
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.facts.length, 0);
});

test('browser_required personal Telegram story dry-run and live claim use the personal profile route', async () => {
    const story = approvedTask({
        status: 'browser_required', publication_mode: 'browser_required',
        type: 'telegram:story', visual_placement: 'story',
        quality_report: { handoff_bundle: { placement_contract: {
            poll: { supported: false, configuration_mode: 'not_supported' }
        } } }
    });
    const dry = harness(story);
    const preview = await dry.service.execute({ projectId: 10, taskId: 779, dryRun: true });
    assert.equal(preview.delivery, 'mtproto_personal_story');
    assert.equal(preview.target, 'personal_profile');
    assert.equal(dry.calls.provider.length, 0);

    const live = harness(story);
    const result = await live.service.execute({
        projectId: 10, taskId: 779, idempotencyKey: 'task-779-story-publish-r2'
    });
    assert.equal(result.delivery_method, 'mtproto_personal_story');
    assert.deepEqual(live.calls.provider, [{
        projectId: 10, taskId: 779, caption: 'Accepted publication text',
        imageUrl: 'https://cdn.example/approved.png', idempotencyKey: 'task-779-story-publish-r2'
    }]);
    assert.equal(live.calls.events[0].command, 'ba_publish_publication_task_claim');
    assert.equal(live.calls.events[0].after_state.target, 'personal_profile');
    assert.equal(live.calls.facts[0].artifactKind, 'story');
    assert.equal(live.calls.facts[0].providerObjectId, '42');
});

test('owner-released personal Telegram story is executable through MTProto personal profile', async () => {
    const story: any = approvedTask({ status: 'ready_for_execution', publication_mode: 'owner_released',
        type: 'telegram:story', visual_placement: 'story', channel_id: 111,
        schedule_at: new Date('2026-09-25T14:30:00.000Z') });
    const releaseEvent = { after_state: {
        task_id: story.id, channel_id: story.channel_id, content_revision: story.content_revision,
        accepted_revision: story.accepted_revision, schedule_at: story.schedule_at.toISOString(),
        body_sha256: createHash('sha256').update(story.draft_text).digest('hex'),
        placement: 'story', publication_mode: 'owner_released'
    } };
    const h = harness(story, { releaseEvent });
    const preview = await h.service.execute({ projectId: 10, taskId: story.id, dryRun: true });
    assert.equal(preview.delivery, 'mtproto_personal_story');
    assert.equal(preview.route_executable, true);
});

test('task1100 dry-run and live send preserve all three ordered frames and the native link area', async () => {
    const story: any = task1100();
    const releaseEvent = { after_state: {
        task_id: 1100, channel_id: 108, content_revision: 4, accepted_revision: 4,
        schedule_at: story.schedule_at.toISOString(),
        body_sha256: createHash('sha256').update(story.draft_text).digest('hex'),
        placement: 'story', publication_mode: 'owner_released', selected_asset_id: 155
    } };
    const dry = harness(story, { releaseEvent });
    const preview: any = await dry.service.execute({ projectId: 10, taskId: 1100, dryRun: true });
    assert.equal(preview.delivery, 'mtproto_personal_story_sequence');
    assert.equal(preview.route_executable, true);
    assert.deepEqual(preview.payload_preview.story_frames.map((frame: any) => ({
        order: frame.order, asset_id: frame.asset_id, checksum_sha256: frame.checksum_sha256,
        native_link_url: frame.native_link?.url || null
    })), [
        { order: 1, asset_id: 153, checksum_sha256: '6033ef06d5a0f463109a09046457fb12c7ab3b284f8c9f6de57aa63a877e4754', native_link_url: null },
        { order: 2, asset_id: 154, checksum_sha256: 'a33c851994f7a63a946aea17dae7de75d930f1c764f09ad884bac17247e37a13', native_link_url: null },
        { order: 3, asset_id: 155, checksum_sha256: 'c34a7b109d01392029b6186ee82b48dba39623a85b5e1ee4be23bffbda038fbf', native_link_url: 'https://t.me/spherical_analyst/1279' }
    ]);
    assert.equal(dry.calls.provider.length, 0);

    const live = harness(story, { releaseEvent });
    const result: any = await live.service.execute({ projectId: 10, taskId: 1100,
        idempotencyKey: 'publish-p10-1100-r4-sequence-v1' });
    assert.equal(result.delivery_method, 'mtproto_personal_story_sequence');
    assert.equal(result.external_id, '42,43,44');
    assert.equal(live.calls.provider.length, 1);
    assert.deepEqual(live.calls.provider[0].frames.map((frame: any) => frame.assetId), [153, 154, 155]);
    assert.equal(live.calls.provider[0].frames[2].nativeLink.url, 'https://t.me/spherical_analyst/1279');
    assert.equal(live.calls.facts[0].providerObjectId, '42,43,44');
});

test('task1100 refuses a partial or reordered approved story sequence before claim', async () => {
    const story: any = task1100();
    story.image_assets = [story.image_assets[0], story.image_assets[2]];
    const releaseEvent = { after_state: {
        task_id: 1100, channel_id: 108, content_revision: 4, accepted_revision: 4,
        schedule_at: story.schedule_at.toISOString(),
        body_sha256: createHash('sha256').update(story.draft_text).digest('hex'),
        placement: 'story', publication_mode: 'owner_released', selected_asset_id: 155
    } };
    const h = harness(story, { releaseEvent });
    await assert.rejects(h.service.execute({ projectId: 10, taskId: 1100, dryRun: true }),
        /TELEGRAM_STORY_SEQUENCE_INCOMPLETE/);
    assert.equal(h.calls.provider.length, 0);
    assert.equal(h.calls.updates.length, 0);
});

test('browser-only feed and a real concurrent publication claim return different errors', async () => {
    const preview = await harness(approvedTask({ status: 'browser_required', publication_mode: 'browser_required' }))
        .service.execute({ projectId: 10, taskId: 779, dryRun: true });
    assert.equal(preview.delivery, 'mtproto');
    assert.equal(preview.route_executable, false);
    assert.equal(preview.route_blocker, 'PUBLICATION_ROUTE_NOT_EXECUTABLE');

    const concurrentPreview = await harness(approvedTask({ status: 'publishing' }))
        .service.execute({ projectId: 10, taskId: 779, dryRun: true });
    assert.equal(concurrentPreview.route_executable, false);
    assert.equal(concurrentPreview.route_blocker, 'PUBLICATION_ATTEMPT_UNCERTAIN');

    await assert.rejects(
        harness(approvedTask({ status: 'browser_required' })).service.execute({
            projectId: 10, taskId: 779, idempotencyKey: 'browser-feed:779'
        }),
        /PUBLICATION_ROUTE_NOT_EXECUTABLE/
    );
    await assert.rejects(
        harness(approvedTask({ status: 'publishing' })).service.execute({
            projectId: 10, taskId: 779, idempotencyKey: 'concurrent:779'
        }),
        /PUBLICATION_ATTEMPT_UNCERTAIN/
    );
});

test('text-only task uses the same normalized payload for dry-run and live publication', async () => {
    const textOnly = approvedTask({
        visual_state: 'NOT_REQUIRED',
        selected_asset_id: null,
        selected_asset: null,
        publication_fact: null
    });
    const dry = harness(textOnly);
    const preview = await dry.service.execute({ projectId: 10, taskId: 779, dryRun: true });
    const live = harness(textOnly);
    await live.service.execute({ projectId: 10, taskId: 779, idempotencyKey: 'publish:779:text-only' });

    assert.deepEqual(preview.payload_preview, {
        text: 'Accepted publication text',
        image_url: null,
        has_image: false
    });
    assert.equal(live.calls.provider[0].text, preview.payload_preview.text);
    assert.equal(live.calls.provider[0].imageUrl, undefined);
});

test('live task publication sends the same payload through MTProto and corrects a blocked fact', async () => {
    const { service, calls } = harness();
    const result = await service.execute({
        projectId: 10,
        taskId: 779,
        idempotencyKey: 'publish:779:r2'
    });

    assert.deepEqual(calls.provider, [{
        projectId: 10,
        taskId: 779,
        channel: approvedTask().channel,
        text: 'Accepted publication text',
        imageUrl: 'https://cdn.example/approved.png'
    }]);
    assert.equal(calls.claimWhere[0].publication_mode, 'connector_auto');
    assert.equal(result.delivery_method, 'mtproto');
    assert.equal(result.external_id, 779);
    assert.equal(calls.events.length, 2);
    assert.equal(calls.facts.length, 1);
    assert.equal(calls.facts[0].outcome, 'published');
    assert.equal(calls.facts[0].providerObjectId, '779');
    assert.match(calls.facts[0].correctionReason, /blocked/i);
});

test('task publisher passes the normalized payload to the MTProto client with forced media upload', async () => {
    const publisherService = require('../services/publisher.service').default;
    const telegramClientService = require('../services/telegram_client.service').default;
    const originalInit = telegramClientService.init;
    const originalPublishPost = telegramClientService.publishPost;
    const calls: any[] = [];
    telegramClientService.init = async () => true;
    telegramClientService.publishPost = async (...args: any[]) => {
        calls.push(args);
        return { id: 779 };
    };
    try {
        const result = await publisherService.publishTelegramTaskMtproto({
            projectId: 10,
            taskId: 779,
            channel: approvedTask().channel,
            text: '  Accepted publication text  ',
            imageUrl: ' https://cdn.example/approved.png '
        });
        assert.deepEqual(calls[0], [
            10,
            '-100123',
            'Accepted publication text',
            'https://cdn.example/approved.png',
            undefined,
            779,
            undefined,
            { forceMediaUpload: true }
        ]);
        assert.equal(result.deliveryMethod, 'mtproto');
        assert.equal(result.publishedLink, 'https://t.me/analystcraft/779');
    } finally {
        telegramClientService.init = originalInit;
        telegramClientService.publishPost = originalPublishPost;
    }
});

test('MTProto media loader downloads an approved HTTPS image into an uploadable buffer', async () => {
    const { loadTelegramRemoteImage } = require('../services/telegram_client.service');
    const remoteFile = await loadTelegramRemoteImage(
        'https://cdn.example/approved.png',
        async () => new Response(Uint8Array.from([137, 80, 78, 71]), {
            status: 200,
            headers: { 'content-type': 'image/png', 'content-length': '4' }
        })
    );
    assert.equal(remoteFile.name, 'approved-visual.png');
    assert.equal(remoteFile.size, 4);
    assert.deepEqual([...remoteFile.buffer], [137, 80, 78, 71]);
});

test('MTProto media loader rejects local hosts and non-image responses', async () => {
    const { loadTelegramRemoteImage } = require('../services/telegram_client.service');
    await assert.rejects(
        loadTelegramRemoteImage('https://127.0.0.1/approved.png', async () => new Response()),
        /TELEGRAM_IMAGE_URL_FORBIDDEN/
    );
    await assert.rejects(
        loadTelegramRemoteImage(
            'https://cdn.example/not-an-image',
            async () => new Response('text', { status: 200, headers: { 'content-type': 'text/plain' } })
        ),
        /TELEGRAM_IMAGE_TYPE_INVALID/
    );
});

test('MTProto media loader accepts an approved MP4 without image downgrade', async () => {
    const { loadTelegramRemoteMedia } = require('../services/telegram_client.service');
    const payload = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);
    const remoteFile = await loadTelegramRemoteMedia(
        'https://cdn.example/task-1069.mp4',
        async () => new Response(payload, {
            status: 200,
            headers: { 'content-type': 'video/mp4', 'content-length': String(payload.length) }
        })
    );
    assert.equal(remoteFile.name, 'approved-video.mp4');
    assert.equal(remoteFile.size, payload.length);
});

test('MTProto personal story uses self peer, deterministic identity and provider readback', async (t) => {
    const { TelegramClientService } = require('../services/telegram_client.service');
    const { Api } = require('telegram/tl');
    const requests: any[] = [];
    const fakeClient = {
        uploadFile: async () => new Api.InputFile({ id: 1, parts: 1, name: 'story.png', md5Checksum: '' }),
        invoke: async (request: any) => {
            requests.push(request);
            if (request instanceof Api.stories.CanSendStory) return true;
            if (request instanceof Api.stories.SendStory) {
                return { updates: [new Api.UpdateStoryID({ id: 42, randomId: request.randomId })] };
            }
            if (request instanceof Api.stories.GetStoriesByID) return { stories: [{ id: 42 }] };
            if (request instanceof Api.stories.ExportStoryLink) return { link: 'https://t.me/i/s/42' };
            throw new Error(`Unexpected request ${request.className}`);
        }
    };
    const service = new TelegramClientService();
    service.getClient = async () => fakeClient;
    t.mock.method(globalThis, 'fetch', async () => new Response(Uint8Array.from([137, 80, 78, 71]), {
        status: 200, headers: { 'content-type': 'image/png' }
    }));

    const result = await service.publishPersonalStory({
        projectId: 10, caption: 'Story caption', imageUrl: 'https://cdn.example/story.png',
        idempotencyKey: 'story:779:r2'
    });

    assert.deepEqual(result, { storyId: 42, publicLink: 'https://t.me/i/s/42' });
    assert.ok(requests[0].peer instanceof Api.InputPeerSelf);
    assert.ok(requests[1].peer instanceof Api.InputPeerSelf);
    assert.ok(requests[2] instanceof Api.stories.GetStoriesByID);
    assert.ok(requests[3] instanceof Api.stories.ExportStoryLink);
});

test('file and data assets are rejected before MTProto is called', async () => {
    for (const fileUrl of ['file:///tmp/approved.png', 'data:image/png;base64,AAAA']) {
        const { service, calls } = harness(approvedTask({
            selected_asset: { ...approvedTask().selected_asset, file_url: fileUrl }
        }));
        await assert.rejects(
            service.execute({ projectId: 10, taskId: 779, dryRun: true }),
            /APPROVED_VISUAL_NOT_SERVER_RESOLVABLE/
        );
        assert.equal(calls.provider.length, 0);
    }
});

test('missing accepted text and stale approved assets are rejected', async () => {
    await assert.rejects(
        harness(approvedTask({ draft_text: '   ' })).service.execute({ projectId: 10, taskId: 779, dryRun: true }),
        /TELEGRAM_TEXT_REQUIRED/
    );
    await assert.rejects(
        harness(approvedTask({
            selected_asset: { ...approvedTask().selected_asset, content_revision: 1 }
        })).service.execute({ projectId: 10, taskId: 779, dryRun: true }),
        /APPROVED_VISUAL_REQUIRED/
    );
});

test('idempotency replay returns the confirmed result without another provider call', async () => {
    const cachedResult = {
        mode: 'published',
        task_id: 779,
        published_link: 'https://t.me/analystcraft/779',
        external_id: 779,
        delivery_method: 'mtproto'
    };
    const { service, calls } = harness(approvedTask(), {
        cached: { content_item_id: 779, after_state: cachedResult }
    });
    const result = await service.execute({ projectId: 10, taskId: 779, idempotencyKey: 'publish:779:r2' });
    assert.deepEqual(result, { ...cachedResult, replayed: true });
    assert.equal(calls.provider.length, 0);
});

test('an uncertain provider failure creates no fact and cannot be treated as published', async () => {
    const { service, calls } = harness(approvedTask(), { providerError: new Error('connection lost') });
    await assert.rejects(
        service.execute({ projectId: 10, taskId: 779, idempotencyKey: 'publish:779:r2' }),
        /TELEGRAM_PUBLICATION_UNCERTAIN/
    );
    assert.equal(calls.facts.length, 0);
    assert.equal(calls.events.length, 1);
    assert.equal(calls.updates[calls.updates.length - 1].status, 'publishing');
});

test('Telegram cannot substitute an unrelated sequence for the selected story before claim', async () => {
    const single = { ...task1100Frame(201, 1, 'a'.repeat(64)), alt_text: 'Single', provenance: {
        planner_storage: { managed: true, mime_type: 'image/jpeg', sha256: 'a'.repeat(64) }
    } };
    const releaseEvent = { after_state: {
        task_id: 1100, channel_id: 108, content_revision: 4, accepted_revision: 4,
        schedule_at: '2026-10-11T23:59:59.000Z',
        body_sha256: createHash('sha256').update(STORY_SEQUENCE_BODY).digest('hex'),
        placement: 'story', publication_mode: 'owner_released', selected_asset_id: single.id
    } };
    const h = harness({ ...task1100(), selected_asset_id: single.id, selected_asset: single }, { releaseEvent });
    await assert.rejects(h.service.execute({ projectId: 10, taskId: 1100, dryRun: true }),
        /TELEGRAM_STORY_SEQUENCE_PACKAGE_CHANGED/);
    assert.deepEqual(h.calls.provider, []);
    assert.deepEqual(h.calls.updates, []);
});

test('Telegram picks only the selected sequence and rejects conflicting or missing bindings', () => {
    const { resolveTelegramStoryFrames } = require('../services/telegram_story_sequence') as typeof import('../services/telegram_story_sequence');
    const frames = [1, 2, 3].map(index => task1100Frame(index, index, 'a'.repeat(64)));
    const other = frames.map(frame => ({ ...frame, id: frame.id + 10,
        provenance: { ...frame.provenance, sequence_key: 'another' } }));
    const item = { ...task1100(), selected_asset_id: 2, selected_asset: frames[1], image_assets: [...other, ...frames] };
    assert.deepEqual(resolveTelegramStoryFrames(item)?.map(frame => frame.assetId), [1, 2, 3]);
    for (const changes of [{ selected_asset_id: null }, { selected_asset: other[1] }, { image_assets: [] },
        { selected_asset: { ...frames[1], file_url: 'https://cdn.example/different.jpg' } },
        { selected_asset: { ...frames[1], status: 'rejected' } }, { accepted_revision: 5 }]) {
        assert.throws(() => resolveTelegramStoryFrames({ ...item, ...changes }), /TELEGRAM_STORY_SEQUENCE_PACKAGE_CHANGED/);
    }
});
