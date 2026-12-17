import test from 'node:test';
import assert from 'node:assert/strict';
import { TelegramClient } from 'telegram';
import { Api } from 'telegram/tl';
import { TelegramClientService } from '../services/telegram_client.service';

function box(type: string, data: Buffer): Buffer {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length + 8); head.write(type, 4); return Buffer.concat([head, data]);
}
function mp4(width: number, height: number, durationMs = 61867): Buffer {
    const tkhd = Buffer.alloc(84); tkhd.writeInt32BE(65536, 40); tkhd.writeInt32BE(65536, 56);
    tkhd.writeUInt32BE(width * 65536, 76); tkhd.writeUInt32BE(height * 65536, 80);
    const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(1000, 12); mdhd.writeUInt32BE(durationMs, 16);
    const hdlr = Buffer.alloc(20); hdlr.write('vide', 8);
    return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('trak', Buffer.concat([
        box('tkhd', tkhd), box('mdia', Buffer.concat([box('mdhd', mdhd), box('hdlr', hdlr)]))
    ])))]);
}
test('channel MP4 upload carries actual portrait, landscape and square video attributes', async () => {
    const originalFetch = globalThis.fetch;
    try {
        for (const [width, height] of [[1080, 1920], [1920, 1080], [1080, 1080]]) {
            const bytes = mp4(width!, height!);
            globalThis.fetch = async () => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'video/mp4' } });
            let sent: NonNullable<Parameters<TelegramClient['sendMessage']>[1]> | undefined;
            const client = { getEntity: async () => ({}), sendMessage: async (_entity: unknown, params: NonNullable<Parameters<TelegramClient['sendMessage']>[1]>) => { sent = params; return { id: 21 }; } };
            const service = new TelegramClientService(); service.getClient = async () => client as unknown as TelegramClient;
            await service.publishPost(7, '@fixture', 'An accepted video', 'https://media.example/accepted.mp4', undefined, undefined, undefined, { forceMediaUpload: true });
            const video = sent?.attributes?.find(a => a instanceof Api.DocumentAttributeVideo);
            assert.ok(video instanceof Api.DocumentAttributeVideo, 'explicit video attribute is required; GramJS defaults are 1x1');
            assert.equal(video.w, width); assert.equal(video.h, height); assert.equal(video.duration, 61.867); assert.equal(video.supportsStreaming, true);
        }
    } finally { globalThis.fetch = originalFetch; }
});
test('malformed uploaded MP4 fails before sending', async () => {
    const originalFetch = globalThis.fetch; let sends = 0;
    try {
        globalThis.fetch = async () => new Response(new Uint8Array(Buffer.from('0000ftypisom0000')), { headers: { 'content-type': 'video/mp4' } });
        const client = { getEntity: async () => ({}), sendMessage: async () => { sends++; return { id: 21 }; } };
        const service = new TelegramClientService(); service.getClient = async () => client as unknown as TelegramClient;
        await assert.rejects(service.publishPost(7, '@fixture', 'Video', 'https://media.example/accepted.mp4', undefined, undefined, undefined, { forceMediaUpload: true }));
        assert.equal(sends, 0);
    } finally { globalThis.fetch = originalFetch; }
});

test('video metadata honors display rotation and rejects truncated, missing-track and oversized boxes', async () => {
    const { readTelegramVideoMetadata } = await import('../services/telegram_video_metadata');
    const rotated = mp4(1920, 1080); const tk = rotated.indexOf(Buffer.from('tkhd')) + 4;
    rotated.writeInt32BE(0, tk + 40); rotated.writeInt32BE(65536, tk + 44); rotated.writeInt32BE(-65536, tk + 52); rotated.writeInt32BE(0, tk + 56);
    assert.deepEqual(readTelegramVideoMetadata(rotated), { width: 1080, height: 1920, durationSeconds: 61.867 });
    assert.throws(() => readTelegramVideoMetadata(rotated.subarray(0, rotated.length - 1)), /METADATA_INVALID/);
    const audio = mp4(1080, 1920); audio.write('soun', audio.indexOf(Buffer.from('vide')));
    assert.throws(() => readTelegramVideoMetadata(audio), /METADATA_INVALID/);
    const oversized = mp4(1080, 1920); oversized.writeUInt32BE(0xffffffff, 0);
    assert.throws(() => readTelegramVideoMetadata(oversized), /METADATA_INVALID/);
    assert.throws(() => readTelegramVideoMetadata(mp4(0, 1920)), /METADATA_INVALID/);
    assert.throws(() => readTelegramVideoMetadata(mp4(1080, 1920, 0)), /METADATA_INVALID/);
});
test('image upload behavior and long captions remain intact', async () => {
    const originalFetch = globalThis.fetch;
    try {
        const sent: NonNullable<Parameters<TelegramClient['sendMessage']>[1]>[] = [];
        const client = { getEntity: async () => ({}), sendMessage: async (_entity: unknown, p: NonNullable<Parameters<TelegramClient['sendMessage']>[1]>) => { sent.push(p); return { id: 21 }; } };
        const service = new TelegramClientService(); service.getClient = async () => client as unknown as TelegramClient;
        globalThis.fetch = async () => new Response(new Uint8Array([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } });
        await service.publishPost(7, '@fixture', 'Image', 'https://media.example/image.jpg', undefined, undefined, undefined, { forceMediaUpload: true });
        assert.equal(sent[0]?.attributes, undefined); assert.equal(sent[0]?.message, 'Image');
        const caption = 'Accepted caption '.repeat(80);
        globalThis.fetch = async () => new Response(new Uint8Array(mp4(1080, 1920)), { headers: { 'content-type': 'video/mp4' } });
        await service.publishPost(7, '@fixture', caption, 'https://media.example/video.mp4', undefined, undefined, undefined, { forceMediaUpload: true });
        assert.equal(sent[1]?.message, caption); assert.ok(sent[1]?.attributes?.some(a => a instanceof Api.DocumentAttributeVideo));
    } finally { globalThis.fetch = originalFetch; }
});
