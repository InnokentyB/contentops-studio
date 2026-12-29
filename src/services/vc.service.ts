interface VCConfig {
    access_token?: string; // X-Device-Token
    subsite_id?: string;
    webhook_url?: string;
}

interface VCOsnovaResponse {
    result?: {
        id?: number;
        url?: string;
    };
    error?: {
        message?: string;
    };
}

interface VCWebhookResponse {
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

class VCService {
    /**
     * Publishes a post/article to VC.ru via the Osnova API or a verified HTTPS webhook.
     * Fails closed when neither transport is configured.
     */
    async publishPost(
        config: VCConfig,
        text: string,
        imageUrl?: string,
        title?: string
    ): Promise<string> {
        const postTitle = title || 'Без названия';

        // 1. Attempt direct API request if credentials exist
        if (config.access_token && config.subsite_id) {
            try {
                const response = await fetch('https://api.vc.ru/v1.9/entry/create', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-Device-Token': config.access_token,
                        'User-Agent': 'contentops-studio-app/1.0.0 (Desktop; macOS/15.0; ru; 1920x1080)'
                    },
                    body: new URLSearchParams({
                        title: postTitle,
                        text: text,
                        subsite_id: config.subsite_id
                    }).toString()
                });

                if (response.ok) {
                    const data = (await response.json()) as VCOsnovaResponse;
                    if (data.result?.url) {
                        return data.result.url;
                    }
                    if (data.error?.message) {
                        throw new Error(`Osnova API returned error: ${data.error.message}`);
                    }
                    throw new Error('Osnova API response format is invalid (no result URL)');
                } else {
                    const errText = await response.text();
                    throw new Error(`Osnova API request failed with status ${response.status}: ${errText}`);
                }
            } catch (apiErr: unknown) {
                console.error('[VCService] Failed direct Osnova API post:', apiErr);
                throw apiErr;
            }
        }

        // 2. Webhook forwarding requiring a verified HTTPS publication URL
        if (config.webhook_url) {
            const publicationPayload = {
                title: postTitle,
                text,
                imageUrl: imageUrl || null,
                subsite_id: config.subsite_id || 'personal',
                published_at: new Date().toISOString()
            };
            const response = await fetch(config.webhook_url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(publicationPayload)
            });
            if (!response.ok) {
                throw new Error(`[VC_WEBHOOK_FAILED] VC webhook returned status ${response.status}`);
            }
            const data = (await response.json().catch(() => null)) as VCWebhookResponse | null;
            const verifiedUrl = parseVerifiedHttpsUrl(data?.url ?? data?.published_url);
            if (!verifiedUrl) {
                throw new Error('[VC_PUBLICATION_URL_MISSING] VC webhook did not return a valid HTTPS publication URL');
            }
            return verifiedUrl;
        }

        throw new Error('[VC_CONNECTOR_UNAVAILABLE] VC.ru direct publication requires configured API credentials or a verified webhook; use manual handoff instead.');
    }
}

export default new VCService();
