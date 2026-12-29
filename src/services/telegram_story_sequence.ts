export type TelegramStoryNativeLink = {
    url: string;
    label: string;
    canvasWidth: number;
    canvasHeight: number;
    centerX: number;
    centerY: number;
    width: number;
    height: number;
};

export type TelegramStoryFrame = {
    order: number;
    assetId: number;
    imageUrl: string;
    checksumSha256: string;
    caption: string;
    nativeLink?: TelegramStoryNativeLink;
};

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

function resolveNativeLink(value: unknown): TelegramStoryNativeLink | undefined {
    const link = asRecord(value);
    if (link.required !== true || link.must_be_native_clickable !== true) {
        return undefined;
    }
    const placement = asRecord(link.placement);
    const url = typeof link.url === 'string' ? link.url.trim() : '';
    const label = typeof link.label === 'string' ? link.label.trim() : '';
    const centerX = Number(placement.center_x_px);
    const centerY = Number(placement.center_y_px);
    const width = Number(placement.width_px);
    const height = Number(placement.height_px);
    if (!url.startsWith('https://') || !label
        || !Number.isFinite(centerX) || !Number.isFinite(centerY)
        || !Number.isFinite(width) || !Number.isFinite(height)
        || width <= 0 || height <= 0) {
        throw new Error('[TELEGRAM_STORY_NATIVE_LINK_CHANGED] Story native link sticker metadata is invalid');
    }
    return {
        url,
        label,
        canvasWidth: 1080,
        canvasHeight: 1920,
        centerX,
        centerY,
        width,
        height,
    };
}

export function resolveTelegramStoryFrames(task: unknown): TelegramStoryFrame[] | null {
    const item = asRecord(task);
    if (item.visual_placement !== 'story') return null;
    const selected = asRecord(item.selected_asset);
    const selectedProvenance = asRecord(selected.provenance);
    const selectedAssetId = item.selected_asset_id;
    const assets: unknown[] = Array.isArray(item.image_assets) ? item.image_assets : [];
    const acceptedRevision = item.accepted_revision;
    const candidates = assets.map(asRecord).filter(asset => {
        const provenance = asRecord(asset.provenance);
        const sequenceKey = typeof provenance.sequence_key === 'string' ? provenance.sequence_key.trim() : '';
        const frameCount = Number(provenance.frame_count);
        return asset.status === 'approved'
            && asset.placement === 'story'
            && (acceptedRevision == null || asset.content_revision === acceptedRevision)
            && Boolean(sequenceKey)
            && Number.isInteger(frameCount)
            && frameCount > 1;
    });
    const expectsSequence = Boolean(selectedProvenance.sequence_key) || Number(selectedProvenance.frame_count) > 1;
    if (candidates.length === 0 && !expectsSequence) {
        return null;
    }

    const matches = candidates.filter(asset => asset.id === selectedAssetId);
    const candidate = matches[0];
    const binding = asRecord(candidate?.provenance);
    const sequenceKey = String(binding.sequence_key).trim();
    if (matches.length !== 1 || (item.selected_asset !== undefined && (
        selected.id !== selectedAssetId || selected.status !== 'approved' || selected.placement !== 'story'
        || selected.content_revision !== candidate.content_revision || selected.file_url !== candidate.file_url
        || String(selectedProvenance.sequence_key).trim() !== sequenceKey
        || selectedProvenance.frame_index !== binding.frame_index || selectedProvenance.frame_count !== binding.frame_count
        || asRecord(selectedProvenance.planner_storage).sha256 !== asRecord(binding.planner_storage).sha256
    ))) {
        throw new Error('[TELEGRAM_STORY_SEQUENCE_PACKAGE_CHANGED] Select an approved frame in the accepted sequence and review the package before retrying.');
    }
    const scoped = candidates
        .filter(asset => String(asRecord(asset.provenance).sequence_key).trim() === sequenceKey)
        .sort((left, right) => (
            Number(asRecord(left.provenance).frame_index)
            - Number(asRecord(right.provenance).frame_index)
        ));

    const expectedCount = Number(binding.frame_count);
    if (!Number.isInteger(expectedCount) || expectedCount < 2 || scoped.length !== expectedCount) {
        throw new Error('[TELEGRAM_STORY_SEQUENCE_INCOMPLETE] Story sequence is missing one or more approved frames');
    }

    return scoped.map((asset, index): TelegramStoryFrame => {
        const provenance = asRecord(asset.provenance);
        const storage = asRecord(provenance.planner_storage);
        const order = index + 1;
        const sha256 = typeof storage.sha256 === 'string' ? storage.sha256.trim() : '';
        const fileUrl = typeof asset.file_url === 'string' ? asset.file_url.trim() : '';
        const assetId = Number(asset.id);
        if (Number(provenance.frame_count) !== expectedCount
            || Number(provenance.frame_index) !== order
            || !Number.isInteger(assetId) || assetId <= 0
            || storage.managed !== true
            || !sha256
            || !fileUrl.startsWith('https://')) {
            throw new Error('[TELEGRAM_STORY_SEQUENCE_PACKAGE_CHANGED] Story sequence frame binding is invalid');
        }
        const frame: TelegramStoryFrame = {
            order,
            assetId,
            imageUrl: fileUrl,
            checksumSha256: sha256,
            caption: '',
        };
        const nativeLink = resolveNativeLink(provenance.native_link_sticker);
        if (nativeLink) {
            frame.nativeLink = nativeLink;
        }
        return frame;
    });
}
