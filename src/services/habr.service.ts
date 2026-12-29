interface HabrConfig {
    api_token?: string;
    webhook_url?: string;
    hub_ids?: string[];
    cookies?: string;
}

interface WebhookPublishResponse {
    url?: unknown;
    published_url?: unknown;
}

function parseVerifiedHttpsUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || /mock-/i.test(trimmed)) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

class HabrService {
    /**
     * Publishes a post/article to Habr.
     * Fails closed unless cookies (Puppeteer) or a verified HTTPS webhook are configured.
     */
    async publishPost(
        config: HabrConfig,
        text: string,
        imageUrl?: string,
        title?: string
    ): Promise<string> {
        const postTitle = title || 'Без названия';

        // 0. Use Puppeteer automation if cookies are configured
        if (config.cookies) {
            try {
                const puppeteerPublisherService = require('./puppeteer_publisher.service').default;
                return await puppeteerPublisherService.publishToHabr(
                    { cookies: config.cookies, hub_ids: config.hub_ids },
                    postTitle,
                    text,
                    imageUrl
                );
            } catch (err: unknown) {
                console.error('[HabrService] Puppeteer publication failed:', err);
                throw err;
            }
        }

        // 1. Optional webhook forwarding requiring a verified HTTPS publication URL
        if (config.webhook_url) {
            const publicationPayload = {
                title: postTitle,
                body: text,
                imageUrl: imageUrl || null,
                hub_ids: config.hub_ids || [],
                published_at: new Date().toISOString()
            };
            const response = await fetch(config.webhook_url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(config.api_token ? { Authorization: `Bearer ${config.api_token}` } : {})
                },
                body: JSON.stringify(publicationPayload)
            });
            if (!response.ok) {
                throw new Error(`[HABR_WEBHOOK_FAILED] Habr webhook returned status ${response.status}`);
            }
            const data = (await response.json().catch(() => null)) as WebhookPublishResponse | null;
            const verifiedUrl = parseVerifiedHttpsUrl(data?.url ?? data?.published_url);
            if (!verifiedUrl) {
                throw new Error('[HABR_PUBLICATION_URL_MISSING] Habr webhook did not return a valid HTTPS publication URL');
            }
            return verifiedUrl;
        }

        throw new Error('[HABR_CONNECTOR_UNAVAILABLE] Habr direct publication requires configured cookies or a verified webhook; use manual handoff instead.');
    }
}

export default new HabrService();
