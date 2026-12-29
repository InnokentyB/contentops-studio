export type PlatformDeliveryClass =
    | 'direct_api'
    | 'remote_adapter'
    | 'browser_governed'
    | 'manual_only';

export type PlatformTextFormat = 'markdown' | 'plain_text' | 'html';
export type PlatformLinkPolicy = 'inline' | 'canonical_url' | 'first_comment' | 'bio';

export type PlatformCatalogEntry = {
    type: string;
    label: string;
    aliases: readonly string[];
    deliveryClass: PlatformDeliveryClass;
    placements: readonly string[];
    manualHandoffSupported: boolean;
    defaultWorkflowMode: 'prepare_only' | 'manual_handoff' | 'approval_required' | 'auto_publish';
    defaultLanguage: 'ru' | 'en';
    textFormat: PlatformTextFormat;
    linkPolicy: PlatformLinkPolicy;
    omitFromDefaultPlacements?: boolean;
};

export const PLATFORM_CATALOG: readonly PlatformCatalogEntry[] = [
    {
        type: 'telegram',
        label: 'Telegram',
        aliases: ['telegram_chat'],
        deliveryClass: 'direct_api',
        placements: ['feed', 'story', 'album'],
        manualHandoffSupported: false,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'inline',
    },
    {
        type: 'vk',
        label: 'VKontakte (VK)',
        aliases: [],
        deliveryClass: 'remote_adapter',
        placements: ['feed', 'story', 'article_cover', 'video_cover', 'clip'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'dzen',
        label: 'Zen (Dzen)',
        aliases: ['zen', 'zen_article'],
        deliveryClass: 'remote_adapter',
        placements: ['article_cover', 'feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'auto_publish',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'inline',
    },
    {
        type: 'linkedin',
        label: 'LinkedIn',
        aliases: [],
        deliveryClass: 'direct_api',
        placements: ['feed', 'carousel'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'en',
        textFormat: 'plain_text',
        linkPolicy: 'first_comment',
    },
    {
        type: 'threads',
        label: 'Threads',
        aliases: [],
        deliveryClass: 'browser_governed',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'en',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'x',
        label: 'X (Twitter)',
        aliases: [],
        deliveryClass: 'browser_governed',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'en',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'setka',
        label: 'Setka',
        aliases: [],
        deliveryClass: 'browser_governed',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'devto',
        label: 'DEV.to',
        aliases: [],
        deliveryClass: 'direct_api',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'en',
        textFormat: 'markdown',
        linkPolicy: 'canonical_url',
    },
    {
        type: 'medium',
        label: 'Medium',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'en',
        textFormat: 'markdown',
        linkPolicy: 'canonical_url',
    },
    {
        type: 'habr',
        label: 'Habr',
        aliases: ['habr_article'],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'canonical_url',
    },
    {
        type: 'vc',
        label: 'VC.ru',
        aliases: ['vc_article'],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'inline',
    },
    {
        type: 'tproger',
        label: 'Tproger',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'inline',
    },
    {
        type: 'substack',
        label: 'Substack',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'en',
        textFormat: 'markdown',
        linkPolicy: 'canonical_url',
    },
    {
        type: 'tenchat',
        label: 'TenChat',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'site',
        label: 'Website / Blog',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'canonical_url',
    },
    {
        type: 'ok',
        label: 'Odnoklassniki (OK)',
        aliases: ['odnoklassniki'],
        deliveryClass: 'direct_api',
        placements: ['feed'],
        manualHandoffSupported: false,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'reddit',
        label: 'Reddit',
        aliases: [],
        deliveryClass: 'direct_api',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'approval_required',
        defaultLanguage: 'en',
        textFormat: 'markdown',
        linkPolicy: 'inline',
        omitFromDefaultPlacements: true,
    },
    {
        type: 'tilda',
        label: 'Tilda',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'canonical_url',
        omitFromDefaultPlacements: true,
    },
    {
        type: 'youtube',
        label: 'YouTube',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['video_cover', 'short'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'instagram',
        label: 'Instagram',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['feed', 'story', 'reel'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'bio',
    },
    {
        type: 'tiktok',
        label: 'TikTok',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['video_cover', 'short'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'bio',
    },
    {
        type: 'hackernews',
        label: 'Hacker News',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'en',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'indiehackers',
        label: 'Indie Hackers',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['feed', 'article_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'en',
        textFormat: 'markdown',
        linkPolicy: 'inline',
        omitFromDefaultPlacements: true,
    },
    {
        type: 'facebook',
        label: 'Facebook',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['feed'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'en',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'email',
        label: 'Email Newsletter',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['body'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'inline',
    },
    {
        type: 'video',
        label: 'Video',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['video_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'plain_text',
        linkPolicy: 'inline',
    },
    {
        type: 'custom_manual',
        label: 'Custom Manual Channel',
        aliases: [],
        deliveryClass: 'manual_only',
        placements: ['article_cover', 'feed', 'video_cover'],
        manualHandoffSupported: true,
        defaultWorkflowMode: 'manual_handoff',
        defaultLanguage: 'ru',
        textFormat: 'markdown',
        linkPolicy: 'inline',
    },
];

const BY_TYPE_OR_ALIAS = new Map<string, PlatformCatalogEntry>();
for (const entry of PLATFORM_CATALOG) {
    BY_TYPE_OR_ALIAS.set(entry.type, entry);
    for (const alias of entry.aliases) {
        BY_TYPE_OR_ALIAS.set(alias, entry);
    }
}

export function normalizePlatformType(type: string): string {
    const normalized = type.trim().toLowerCase();
    return BY_TYPE_OR_ALIAS.get(normalized)?.type ?? normalized;
}

export function getPlatformSpec(type: string): PlatformCatalogEntry | null {
    const normalized = type.trim().toLowerCase();
    return BY_TYPE_OR_ALIAS.get(normalized) ?? null;
}

export function listPlatformCatalog(): PlatformCatalogEntry[] {
    return PLATFORM_CATALOG.map((entry) => ({
        ...entry,
        aliases: [...entry.aliases],
        placements: [...entry.placements],
    }));
}

export function isManualOnlyPlatform(type: string): boolean {
    const spec = getPlatformSpec(type);
    return spec?.deliveryClass === 'manual_only';
}

export function defaultPlacementsMap(): Record<string, string[]> {
    const map: Record<string, string[]> = {};
    for (const entry of PLATFORM_CATALOG) {
        if (entry.omitFromDefaultPlacements) continue;
        map[entry.type] = [...entry.placements];
        for (const alias of entry.aliases) {
            map[alias] = alias === 'zen_article' ? ['article_cover'] : [...entry.placements];
        }
    }
    return map;
}
