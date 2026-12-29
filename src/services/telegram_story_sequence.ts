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
    if (item.visual_placement !== 'story' || !Array.isArray(item.image_assets)) {
        return null;
    }
    const acceptedRevision = item.accepted_revision;
    const candidates = item.image_assets.filter((raw) => {
        const asset = asRecord(raw);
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
    if (candidates.length === 0) {
        return null;
    }

    const selectedAssetId = item.selected_asset_id;
    const selectedCandidate = candidates.find((raw) => asRecord(raw).id === selectedAssetId);
    const sequenceKey = String(asRecord(asRecord(selectedCandidate ?? candidates[0]).provenance).sequence_key).trim();
    const scoped = candidates
        .filter((raw) => String(asRecord(asRecord(raw).provenance).sequence_key).trim() === sequenceKey)
        .sort((left, right) => (
            Number(asRecord(asRecord(left).provenance).frame_index)
            - Number(asRecord(asRecord(right).provenance).frame_index)
        ));

    const expectedCount = Number(asRecord(asRecord(scoped[0]).provenance).frame_count);
    if (!Number.isInteger(expectedCount) || expectedCount < 2 || scoped.length !== expectedCount) {
        throw new Error('[TELEGRAM_STORY_SEQUENCE_INCOMPLETE] Story sequence is missing one or more approved frames');
    }

    return scoped.map((raw, index): TelegramStoryFrame => {
        const asset = asRecord(raw);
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
