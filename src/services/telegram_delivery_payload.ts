export type TelegramDeliveryPayload = {
    text: string;
    imageUrl: string | null;
    imageUrls?: string[];
};

const MIN_TELEGRAM_ALBUM_SIZE = 2;
const MAX_TELEGRAM_ALBUM_SIZE = 10;

export function normalizeTelegramDeliveryPayload(input: {
    text: unknown;
    imageUrl?: unknown;
    imageUrls?: unknown;
}): TelegramDeliveryPayload {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text) {
        throw new Error('[TELEGRAM_TEXT_REQUIRED] Telegram publication text must not be empty');
    }

    if (input.imageUrls !== undefined && input.imageUrls !== null) {
        if (!Array.isArray(input.imageUrls)) {
            throw new Error('[TELEGRAM_ALBUM_SIZE_INVALID] Telegram album imageUrls must be an array of 2 to 10 items');
        }
        const normalizedUrls = input.imageUrls
            .map((value) => (typeof value === 'string' ? value.trim() : ''))
            .filter(Boolean);
        if (normalizedUrls.length < MIN_TELEGRAM_ALBUM_SIZE || normalizedUrls.length > MAX_TELEGRAM_ALBUM_SIZE) {
            throw new Error('[TELEGRAM_ALBUM_SIZE_INVALID] Telegram album requires between 2 and 10 images');
        }
        return {
            text,
            imageUrl: normalizedUrls[0],
            imageUrls: normalizedUrls
        };
    }

    const imageUrl = typeof input.imageUrl === 'string' && input.imageUrl.trim()
        ? input.imageUrl.trim()
        : null;

    return { text, imageUrl };
}

export function buildTelegramDeliveryPreview(payload: TelegramDeliveryPayload) {
    return {
        text: payload.text,
        image_url: payload.imageUrl,
        has_image: Boolean(payload.imageUrl),
        ...(payload.imageUrls ? { image_urls: payload.imageUrls, album_size: payload.imageUrls.length } : {})
    };
}
