import { resolveEffectiveChannelConfig } from '../utils/channel.utils';

const DEVTO_ARTICLES_ENDPOINT = 'https://dev.to/api/articles';
const DEVTO_REQUEST_TIMEOUT_MS = 15_000;
const MAX_TAGS = 4;

export interface DevtoArticleParams {
    title: string;
    bodyMarkdown: string;
    coverImageUrl?: string;
    canonicalUrl?: string;
    tags?: string[];
    series?: string;
    published?: boolean;
}

export interface DevtoPublishResult {
    id: number;
    url: string;
    slug: string | null;
}

type FetchLike = typeof fetch;

function asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function isManualOnlyConfig(config: Record<string, unknown>): boolean {
    const workflowMode = String(config.workflow_mode ?? '').trim().toLowerCase();
    if (['manual', 'manual_handoff', 'prepare_only', 'browser_required'].includes(workflowMode)) {
        return true;
    }
    const modes = config.execution_modes;
    return Array.isArray(modes) && modes.length > 0
        && modes.every((mode) => typeof mode === 'string'
            && ['manual', 'manual_handoff', 'browser_required', 'browser'].includes(mode.trim().toLowerCase()));
}

function isValidHttpsUrl(raw: string): boolean {
    try {
        const parsed = new URL(raw);
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
    } catch {
        return false;
    }
}

function normalizeTags(tags?: string[]): string[] {
    if (!Array.isArray(tags)) return [];
    const normalized: string[] = [];
    for (const tag of tags) {
        if (typeof tag !== 'string') continue;
        const cleaned = tag.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (cleaned && !normalized.includes(cleaned)) {
            normalized.push(cleaned);
        }
        if (normalized.length >= MAX_TAGS) break;
    }
    return normalized;
}

function extractApiKey(config: unknown): string | null {
    const resolved = asRecord(resolveEffectiveChannelConfig('devto', config));
    if (isManualOnlyConfig(resolved)) return null;
    const rawKey = typeof resolved.api_key === 'string' ? resolved.api_key.trim() : '';
    return rawKey || null;
}

export function isDevtoApiReady(config: unknown): boolean {
    try {
        return Boolean(extractApiKey(config));
    } catch {
        return false;
    }
}

export async function publishDevtoArticle(
    config: unknown,
    params: DevtoArticleParams,
    fetchImpl: FetchLike = fetch
): Promise<DevtoPublishResult> {
    const apiKey = extractApiKey(config);
    if (!apiKey) {
        throw new Error('[DEVTO_API_FAILED_BEFORE_SUBMIT:API_KEY_REQUIRED] DEV.to API key is required or channel is manual-only');
    }

    const title = params.title.trim();
    const bodyMarkdown = params.bodyMarkdown.trim();
    if (!title) {
        throw new Error('[DEVTO_API_FAILED_BEFORE_SUBMIT:TITLE_REQUIRED] DEV.to article title is required');
    }
    if (!bodyMarkdown) {
        throw new Error('[DEVTO_API_FAILED_BEFORE_SUBMIT:BODY_REQUIRED] DEV.to article body is required');
    }

    const article: Record<string, unknown> = {
        title,
        body_markdown: bodyMarkdown,
        published: params.published ?? true,
    };

    if (params.coverImageUrl?.trim()) {
        const cover = params.coverImageUrl.trim();
        if (!isValidHttpsUrl(cover)) {
            throw new Error('[DEVTO_API_FAILED_BEFORE_SUBMIT:INVALID_COVER_URL] DEV.to cover image must be a valid HTTPS URL');
        }
        article.main_image = cover;
    }

    if (params.canonicalUrl?.trim()) {
        const canonical = params.canonicalUrl.trim();
        if (!isValidHttpsUrl(canonical)) {
            throw new Error('[DEVTO_API_FAILED_BEFORE_SUBMIT:INVALID_CANONICAL_URL] DEV.to canonical URL must be a valid HTTPS URL');
        }
        article.canonical_url = canonical;
    }

    const tags = normalizeTags(params.tags);
    if (tags.length > 0) {
        article.tags = tags;
    }

    if (params.series?.trim()) {
        article.series = params.series.trim();
    }

    let response: Response;
    try {
        response = await fetchImpl(DEVTO_ARTICLES_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'api-key': apiKey,
            },
            body: JSON.stringify({ article }),
            signal: AbortSignal.timeout(DEVTO_REQUEST_TIMEOUT_MS),
        });
    } catch {
        throw new Error('[DEVTO_API_UNCERTAIN_AFTER_SUBMIT] DEV.to request failed or timed out');
    }

    if (response.status >= 400 && response.status < 500) {
        throw new Error(`[DEVTO_API_FAILED_BEFORE_SUBMIT:${response.status}] DEV.to rejected the article request`);
    }
    if (!response.ok) {
        throw new Error('[DEVTO_API_UNCERTAIN_AFTER_SUBMIT] DEV.to returned a server error');
    }

    const payload = asRecord(await response.json().catch(() => null));
    const id = typeof payload.id === 'number' && Number.isSafeInteger(payload.id) && payload.id > 0
        ? payload.id
        : null;
    const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
    let validDevtoUrl = false;
    if (rawUrl && isValidHttpsUrl(rawUrl)) {
        const parsed = new URL(rawUrl);
        validDevtoUrl = parsed.hostname === 'dev.to' || parsed.hostname === 'www.dev.to';
    }
    if (!id || !validDevtoUrl) {
        throw new Error('[DEVTO_API_UNCERTAIN_AFTER_SUBMIT] DEV.to returned an incomplete publication receipt');
    }

    return {
        id,
        url: rawUrl,
        slug: typeof payload.slug === 'string' && payload.slug.trim() ? payload.slug.trim() : null,
    };
}
