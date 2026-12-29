import { readPublicProbe, type DnsLookupFn } from './public_https_probe';
import { DiscoveryFailure } from './rss_discovery_diagnostics';
import net from 'node:net';

const MAX_HTML_PROBE_BYTES = 128 * 1024;
const MAX_RSS_BYTES = 512 * 1024;
const MIN_MATCH_SCORE = 0.35;

export interface PermalinkVerificationResult {
    verifiedUrl: string;
    hostname: string;
    domainMatched: boolean;
    httpStatus: number | null;
    titleObserved: string | null;
    canonicalObserved: string | null;
    verifiedAt: string;
}

export interface FeedEntry {
    title: string;
    link: string;
    publishedAt: string | null;
}

export interface FeedTaskMatch {
    taskId: number;
    taskTitle: string | null;
    entryTitle: string;
    entryLink: string;
    publishedAt: string | null;
    score: number;
    confidence: 'high' | 'medium';
}

export type { DnsLookupFn } from './public_https_probe';

function asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function normalizeHostname(hostname: string): string {
    return hostname.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

/** Rejects non-HTTPS, credentials, custom ports, localhost, IP literals, and private host suffixes. */
export function assertSafePublicHttpsUrl(rawUrl: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl.trim());
    } catch {
        throw new DiscoveryFailure('UNSAFE_PUBLIC_URL');
    }
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port
        || !host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')
        || net.isIP(host) !== 0 || host.startsWith('[')) {
        throw new DiscoveryFailure('UNSAFE_PUBLIC_URL');
    }
    return parsed;
}

export function isDomainAllowedForChannel(
    permalink: URL,
    channelConfig: unknown
): { allowed: boolean; expectedHost: string | null } {
    const config = asRecord(channelConfig);
    const rawAccount = asRecord(config.raw_account);
    const effective = { ...rawAccount, ...config };

    let expectedHost: string | null = null;
    if (typeof effective.allowed_domain === 'string' && effective.allowed_domain.trim()) {
        expectedHost = normalizeHostname(effective.allowed_domain);
    } else if (typeof effective.profile_url === 'string' && effective.profile_url.trim()) {
        try {
            expectedHost = normalizeHostname(new URL(effective.profile_url.trim()).hostname);
        } catch {
            expectedHost = null;
        }
    }

    if (!expectedHost) {
        return { allowed: true, expectedHost: null };
    }
    const actualHost = normalizeHostname(permalink.hostname);
    const allowed = actualHost === expectedHost || actualHost.endsWith(`.${expectedHost}`);
    return { allowed, expectedHost };
}

async function readBoundedText(response: Response, maxBytes: number, requireComplete = false): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (requireComplete || total < maxBytes) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
                const remaining = maxBytes - total;
                if (requireComplete && value.byteLength > remaining) throw new DiscoveryFailure('RSS_TOO_LARGE');
                const slice = value.byteLength > remaining ? value.slice(0, remaining) : value;
                chunks.push(slice);
                total += slice.byteLength;
                if (value.byteLength > remaining) break;
            }
        }
    } finally {
        reader.releaseLock();
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

function decodeHtmlEntities(input: string): string {
    return input
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .trim();
}

function stripCdata(input: string): string {
    const trimmed = input.trim();
    const match = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
    return match ? match[1] : trimmed;
}

function extractTagText(block: string, tag: string): string | null {
    const regex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const match = regex.exec(block);
    if (!match) return null;
    return decodeHtmlEntities(stripCdata(match[1]).replace(/<[^>]+>/g, ''));
}

export async function verifyManualPublicationUrl(
    permalink: string,
    channelConfig: unknown,
    options: {
        probeHttp?: boolean;
        lookupImpl?: DnsLookupFn;
    } = {}
): Promise<PermalinkVerificationResult> {
    const parsed = assertSafePublicHttpsUrl(permalink);
    const domainCheck = isDomainAllowedForChannel(parsed, channelConfig);
    if (!domainCheck.allowed) {
        throw new Error(`[PERMALINK_DOMAIN_MISMATCH] Permalink host '${parsed.hostname}' does not match expected channel domain '${domainCheck.expectedHost}'`);
    }

    let httpStatus: number | null = null;
    let titleObserved: string | null = null;
    let canonicalObserved: string | null = null;

    if (options.probeHttp) {
        await readPublicProbe(parsed, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1', options, async response => {
            httpStatus = response.status;
            const contentType = response.headers.get('content-type') ?? '';
            if (response.ok && /text\/html|application\/xhtml/i.test(contentType)) {
                const html = await readBoundedText(response, MAX_HTML_PROBE_BYTES);
                const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
                if (titleMatch) titleObserved = decodeHtmlEntities(titleMatch[1]);
                const canonicalMatch = /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["'][^>]*>/i.exec(html)
                    ?? /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["'][^>]*>/i.exec(html);
                if (canonicalMatch) canonicalObserved = decodeHtmlEntities(canonicalMatch[1]);
            }
        });
    }

    return {
        verifiedUrl: parsed.toString(),
        hostname: normalizeHostname(parsed.hostname),
        domainMatched: domainCheck.allowed,
        httpStatus,
        titleObserved,
        canonicalObserved,
        verifiedAt: new Date().toISOString(),
    };
}

/** Pure dependency-free RSS 2.0 and Atom 1.0 feed parser. */
export function parseFeedEntries(xml: string): FeedEntry[] {
    const entries: FeedEntry[] = [];
    const rssItems = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ?? [];
    for (const block of rssItems) {
        const title = extractTagText(block, 'title');
        const link = extractTagText(block, 'link');
        const publishedAt = extractTagText(block, 'pubDate') ?? extractTagText(block, 'published');
        if (title && link) {
            entries.push({ title, link, publishedAt });
        }
    }
    const atomEntries = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? [];
    for (const block of atomEntries) {
        const title = extractTagText(block, 'title');
        const hrefMatch = /<link[^>]+href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
        const link = hrefMatch ? decodeHtmlEntities(hrefMatch[1]) : extractTagText(block, 'link');
        const publishedAt = extractTagText(block, 'published') ?? extractTagText(block, 'updated');
        if (title && link) {
            entries.push({ title, link, publishedAt });
        }
    }
    return entries;
}

function tokenize(text: string): Set<string> {
    const matches = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    return new Set(matches);
}

/** Suggests candidate matches between feed entries and pending tasks; read-only. */
export function matchFeedEntriesToPendingTasks(
    entries: FeedEntry[],
    pendingTasks: Array<{ id: number; title: string | null; draft_text: string | null }>
): FeedTaskMatch[] {
    const matches: FeedTaskMatch[] = [];
    for (const task of pendingTasks) {
        const taskBasis = task.title?.trim() || task.draft_text?.split(/\r?\n/, 1)[0] || '';
        const taskTokens = tokenize(taskBasis);
        if (taskTokens.size === 0) continue;

        let best: FeedTaskMatch | null = null;
        for (const entry of entries) {
            const entryTokens = tokenize(entry.title);
            if (entryTokens.size === 0) continue;
            let intersection = 0;
            for (const token of taskTokens) {
                if (entryTokens.has(token)) intersection += 1;
            }
            if (intersection === 0) continue;
            const union = taskTokens.size + entryTokens.size - intersection;
            const jaccard = intersection / union;
            const containment = intersection / Math.min(taskTokens.size, entryTokens.size);
            const score = Math.round(Math.max(jaccard, containment * 0.85) * 100) / 100;
            if (score >= MIN_MATCH_SCORE && (!best || score > best.score)) {
                best = {
                    taskId: task.id,
                    taskTitle: task.title,
                    entryTitle: entry.title,
                    entryLink: entry.link,
                    publishedAt: entry.publishedAt,
                    score,
                    confidence: score >= 0.65 ? 'high' : 'medium',
                };
            }
        }
        if (best) matches.push(best);
    }
    return matches.sort((a, b) => b.score - a.score);
}

export async function discoverChannelRssMatches(
    channelConfig: unknown,
    pendingTasks: Array<{ id: number; title: string | null; draft_text: string | null }>,
    options: { lookupImpl?: DnsLookupFn } = {}
): Promise<{ rssUrl: string; scannedEntries: number; matches: FeedTaskMatch[] }> {
    const config = asRecord(channelConfig);
    const rawAccount = asRecord(config.raw_account);
    const effective = { ...rawAccount, ...config };
    const rssRaw = typeof effective.rss_url === 'string' ? effective.rss_url.trim() : '';
    if (!rssRaw) throw new DiscoveryFailure('RSS_URL_NOT_CONFIGURED');
    const parsed = assertSafePublicHttpsUrl(rssRaw);
    const accept = 'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9';
    const xml = await readPublicProbe(parsed, accept, options, async response => {
        if (!response.ok) {
            const temporary = response.status >= 500 || [408, 429].includes(response.status);
            throw new DiscoveryFailure(temporary ? 'RSS_FETCH_FAILED' : 'RSS_HTTP_REJECTED');
        }
        return readBoundedText(response, MAX_RSS_BYTES, true);
    });
    const root = /<(rss|feed|rdf:RDF)\b/i.exec(xml);
    if (!root || !xml.toLowerCase().includes('</' + root[1].toLowerCase() + '>')) {
        throw new DiscoveryFailure('RSS_INVALID_FEED');
    }
    const entries = parseFeedEntries(xml);
    return {
        rssUrl: parsed.toString(),
        scannedEntries: entries.length,
        matches: matchFeedEntriesToPendingTasks(entries, pendingTasks),
    };
}
