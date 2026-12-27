export type FrontendChannelType =
    | 'telegram'
    | 'vk'
    | 'linkedin'
    | 'ok'
    | 'habr'
    | 'vc'
    | 'zen'
    | 'threads'
    | 'medium'
    | 'devto'
    | 'setka'
    | 'x'
    | 'tproger'
    | 'substack'
    | 'tenchat'
    | 'youtube'
    | 'instagram'
    | 'tiktok'
    | 'site'
    | 'custom_manual';

export type ManualPlatformSpec = {
    label: string;
    placeholder: string;
    defaultLanguage: 'ru' | 'en';
    placements: readonly string[];
    helpRu: string;
    helpEn: string;
};

export const MANUAL_ONLY_PLATFORM_SPECS: Partial<Record<FrontendChannelType, ManualPlatformSpec>> = {
    setka: {
        label: 'Setka',
        placeholder: 'https://setka.ru/users/...',
        defaultLanguage: 'ru',
        placements: ['feed'],
        helpRu: 'Planner подготовит пост и обложку 4:3 для управляемого браузера/ручного выпуска.',
        helpEn: 'Planner prepares the post and 4:3 cover for governed browser/manual publication.',
    },
    x: {
        label: 'X (Twitter)',
        placeholder: 'https://x.com/username',
        defaultLanguage: 'en',
        placements: ['feed'],
        helpRu: 'Planner подготовит текстовый пост для управляемого браузера/ручного выпуска.',
        helpEn: 'Planner prepares the text post for governed browser/manual publication.',
    },
    tproger: {
        label: 'Tproger',
        placeholder: 'https://tproger.ru/author/...',
        defaultLanguage: 'ru',
        placements: ['article_cover'],
        helpRu: 'Planner подготовит статью и обложку 1200×630. Публикация выполняется вручную.',
        helpEn: 'Planner prepares the article and 1200×630 cover. Publication remains manual.',
    },
    substack: {
        label: 'Substack',
        placeholder: 'https://yourname.substack.com',
        defaultLanguage: 'en',
        placements: ['article_cover'],
        helpRu: 'Planner подготовит выпуск и обложку 1200×630. Публикация выполняется вручную.',
        helpEn: 'Planner prepares the issue and 1200×630 cover. Publication remains manual.',
    },
    tenchat: {
        label: 'TenChat',
        placeholder: 'https://tenchat.ru/username',
        defaultLanguage: 'ru',
        placements: ['feed'],
        helpRu: 'Planner подготовит пост для ручной публикации в TenChat.',
        helpEn: 'Planner prepares the post for manual publication in TenChat.',
    },
    youtube: {
        label: 'YouTube',
        placeholder: 'https://youtube.com/@channel',
        defaultLanguage: 'ru',
        placements: ['video_cover', 'short'],
        helpRu: 'Planner подготовит описание, обложку 16:9 и вертикальный Short 9:16. Выгрузка вручную.',
        helpEn: 'Planner prepares copy, 16:9 cover, and 9:16 Short. Upload remains manual.',
    },
    instagram: {
        label: 'Instagram',
        placeholder: 'https://instagram.com/username',
        defaultLanguage: 'ru',
        placements: ['feed', 'story', 'reel'],
        helpRu: 'Planner подготовит посты, карусели, сторис и Reels для ручного выпуска.',
        helpEn: 'Planner prepares posts, carousels, stories, and Reels for manual publication.',
    },
    tiktok: {
        label: 'TikTok',
        placeholder: 'https://tiktok.com/@username',
        defaultLanguage: 'ru',
        placements: ['video_cover', 'short'],
        helpRu: 'Planner подготовит вертикальный ролик 9:16 и подпись для ручной выгрузки.',
        helpEn: 'Planner prepares the 9:16 vertical video and caption for manual upload.',
    },
    site: {
        label: 'Website / Blog',
        placeholder: 'https://example.com/blog',
        defaultLanguage: 'ru',
        placements: ['article_cover'],
        helpRu: 'Planner подготовит статью и обложку 1200×630 для публикации в вашем блоге.',
        helpEn: 'Planner prepares the article and 1200×630 cover for your website/blog.',
    },
    custom_manual: {
        label: 'Custom Manual Channel',
        placeholder: 'https://example.com/author',
        defaultLanguage: 'ru',
        placements: ['article_cover', 'feed', 'video_cover'],
        helpRu: 'Универсальный ручной канал без деплоя: задайте формат текста, тип обложки и (опционально) RSS/Atom.',
        helpEn: 'Generic manual channel with no deploy required: choose text format, placement, and optional RSS/Atom.',
    },
};
