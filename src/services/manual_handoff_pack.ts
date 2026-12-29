import { getPlatformSpec, type PlatformLinkPolicy, type PlatformTextFormat } from './platform_catalog';
import { resolveEffectiveTransport, type DeliveryTransport } from './publication_transport';
import { computePublicationPackageHash, extractAssetSha256, resolvePublicationPlacement } from './unified_publication_contract';
import type { UnifiedTaskRecord } from './unified_publication.service';

export interface ManualHandoffPack {
    protocol: 'manual-handoff-pack/1';
    packageHash: string | null;
    platform: string;
    channelId: number | null;
    channelName: string | null;
    transport: DeliveryTransport;
    placement: string;
    textFormat: PlatformTextFormat;
    linkPolicy: PlatformLinkPolicy;
    formattedText: string;
    rawText: string;
    canonicalUrl: string | null;
    profileUrl: string | null;
    editorUrl: string | null;
    rssUrl: string | null;
    selectedAsset: {
        id: number;
        fileUrl: string;
        sha256: string | null;
        placement: string | null;
    } | null;
    albumUrls: string[];
    checklist: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function safeHttpsString(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function isTextFormat(value: unknown): value is PlatformTextFormat {
    return value === 'markdown' || value === 'plain_text' || value === 'html';
}

function extractAlbumUrls(assets: unknown): string[] {
    const record = asRecord(assets);
    const candidate = Array.isArray(record.carousel_images)
        ? record.carousel_images
        : Array.isArray(record.media_urls)
            ? record.media_urls
            : null;
    if (!candidate) return [];
    const urls = candidate
        .map((item) => safeHttpsString(item))
        .filter((item): item is string => item !== null);
    return urls.length >= 2 && urls.length <= 10 ? urls : [];
}

/** Formats accepted copy for the target platform without inventing or dropping meaning. */
export function formatTextForPlatform(rawText: string, format: PlatformTextFormat): string {
    const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (format !== 'plain_text') {
        return normalized;
    }
    return normalized
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/__([^_\n]+)__/g, '$1')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function buildManualHandoffPack(task: UnifiedTaskRecord): ManualHandoffPack {
    const channelConfig = asRecord(task.channel?.config);
    const rawAccount = asRecord(channelConfig.raw_account);
    const effective = { ...rawAccount, ...channelConfig };
    const assets = asRecord(task.assets);

    const resolvedTransport = task.channel
        ? resolveEffectiveTransport(task.channel)
        : { platform: 'unknown', transport: 'manual_handoff' as const, source: 'catalog_default' as const, reason: 'missing_channel' };
    const spec = getPlatformSpec(resolvedTransport.platform);
    const textFormat: PlatformTextFormat = isTextFormat(effective.text_format)
        ? effective.text_format
        : (spec?.textFormat ?? 'markdown');
    const linkPolicy: PlatformLinkPolicy = spec?.linkPolicy ?? 'inline';
    const placement = resolvePublicationPlacement(task.visual_placement);
    const rawText = task.draft_text ?? '';
    const formattedText = formatTextForPlatform(rawText, textFormat);
    const mediaSha256 = task.selected_asset ? extractAssetSha256(task.selected_asset.provenance) : null;
    const packageHash = task.channel && task.channel_id && rawText.trim()
        ? computePublicationPackageHash({
            projectId: task.project_id,
            taskId: task.id,
            channelId: task.channel_id,
            placement,
            text: rawText,
            mediaSha256,
        })
        : null;

    const canonicalUrl = safeHttpsString(assets.canonical_url ?? assets.link_url);
    const profileUrl = safeHttpsString(effective.profile_url);
    const editorUrl = safeHttpsString(effective.editor_url);
    const rssUrl = safeHttpsString(effective.rss_url);
    const albumUrls = extractAlbumUrls(task.assets);

    const checklist: string[] = [
        `Open ${editorUrl || profileUrl || resolvedTransport.platform} with the target channel account.`,
        textFormat === 'plain_text'
            ? 'Paste the plain-text body verbatim (Markdown markers already stripped).'
            : 'Paste the prepared body verbatim without changing facts or links.',
    ];
    if (canonicalUrl && linkPolicy === 'canonical_url') {
        checklist.push(`Set the canonical/original URL to: ${canonicalUrl}`);
    } else if (canonicalUrl && linkPolicy === 'first_comment') {
        checklist.push(`Add this link in the first comment: ${canonicalUrl}`);
    } else if (canonicalUrl && linkPolicy === 'bio') {
        checklist.push(`Verify profile bio points to the destination link: ${canonicalUrl}`);
    }
    if (albumUrls.length >= 2) {
        checklist.push(`Upload all ${albumUrls.length} approved album images in order.`);
    } else if (task.selected_asset) {
        checklist.push(`Attach the approved ${placement} asset (${task.selected_asset.file_url}).`);
    }
    checklist.push('After publishing, paste the public HTTPS permalink into Planner reconcile/confirm to record PublicationFact.');

    return {
        protocol: 'manual-handoff-pack/1',
        packageHash,
        platform: resolvedTransport.platform,
        channelId: task.channel?.id ?? null,
        channelName: task.channel?.name ?? null,
        transport: resolvedTransport.transport,
        placement,
        textFormat,
        linkPolicy,
        formattedText,
        rawText,
        canonicalUrl,
        profileUrl,
        editorUrl,
        rssUrl,
        selectedAsset: task.selected_asset
            ? {
                id: task.selected_asset.id,
                fileUrl: task.selected_asset.file_url,
                sha256: mediaSha256,
                placement: task.selected_asset.placement,
            }
            : null,
        albumUrls,
        checklist,
    };
}
