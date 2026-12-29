import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN ||= '123456:test-token';
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_KEY ||= 'test-supabase-key';

import { normalizeTelegramDeliveryPayload } from '../services/telegram_delivery_payload';

test('normalizeTelegramDeliveryPayload preserves single image and accepts valid 2..10 albums', () => {
    const single = normalizeTelegramDeliveryPayload({ text: 'Hello', imageUrl: ' https://cdn.example.com/1.png ' });
    assert.deepEqual(single, { text: 'Hello', imageUrl: 'https://cdn.example.com/1.png' });

    const album = normalizeTelegramDeliveryPayload({
        text: 'Carousel post',
        imageUrls: [' https://cdn.example.com/1.png ', 'https://cdn.example.com/2.png', 'https://cdn.example.com/3.png'],
    });
    assert.equal(album.text, 'Carousel post');
    assert.equal(album.imageUrl, 'https://cdn.example.com/1.png');
    assert.deepEqual(album.imageUrls, [
        'https://cdn.example.com/1.png',
        'https://cdn.example.com/2.png',
        'https://cdn.example.com/3.png',
    ]);

    assert.throws(
        () => normalizeTelegramDeliveryPayload({ text: 'Too few', imageUrls: ['https://cdn.example.com/1.png'] }),
        /\[TELEGRAM_ALBUM_SIZE_INVALID\]/
    );
    assert.throws(
        () => normalizeTelegramDeliveryPayload({
            text: 'Too many',
            imageUrls: Array.from({ length: 11 }, (_, i) => `https://cdn.example.com/${i}.png`),
        }),
        /\[TELEGRAM_ALBUM_SIZE_INVALID\]/
    );
});

test('buildTelegramAlbumMedia places caption on first item within 1024 chars and overflows cleanly when longer', async () => {
    const { buildTelegramAlbumMedia } = await import('../services/publishers/telegram_publisher');
    const shortCaption = '<b>Title</b>\nCaption body';
    const shortResult = buildTelegramAlbumMedia(
        ['https://cdn.example.com/1.png', 'https://cdn.example.com/2.png'],
        shortCaption
    );
    assert.equal(shortResult.overflowText, null);
    assert.equal(shortResult.media.length, 2);
    assert.deepEqual(shortResult.media[0], {
        type: 'photo',
        media: 'https://cdn.example.com/1.png',
        caption: shortCaption,
        parse_mode: 'HTML',
    });
    assert.deepEqual(shortResult.media[1], {
        type: 'photo',
        media: 'https://cdn.example.com/2.png',
    });

    const longCaption = 'a'.repeat(1100);
    const longResult = buildTelegramAlbumMedia(
        ['https://cdn.example.com/1.png', 'https://cdn.example.com/2.png'],
        longCaption
    );
    assert.equal(longResult.overflowText, longCaption);
    assert.equal(longResult.media[0].caption, undefined);
    assert.equal(longResult.media[1].caption, undefined);
});
