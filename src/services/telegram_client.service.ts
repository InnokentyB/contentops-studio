import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";
import { Api } from "telegram/tl";
import { CustomFile } from "telegram/client/uploads";
import { MarkdownParser } from "telegram/extensions/markdown";
import { getAttributes } from "telegram/Utils";
import { telegramUploadedVideoOptions } from './telegram_video_metadata';
import prisma from "../db";
import { config } from 'dotenv';

import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';
import { createHash } from 'crypto';
import bigInt from 'big-integer';
import {
    decryptTelegramAccountSecrets,
    telegramAccountSecretsAreEncrypted,
    telegramPhoneHint
} from '../utils/telegram_account_secrets';
import { buildTelegramStoryMediaAreas } from './telegram_story_native_link';
import type { TelegramStoryNativeLink } from './telegram_task1100_story_sequence';

config();

const MAX_TELEGRAM_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TELEGRAM_VIDEO_BYTES = 50 * 1024 * 1024;

function assertSafeRemoteImageUrl(rawUrl: string) {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') throw new Error('[TELEGRAM_IMAGE_URL_INVALID] Image URL must use HTTPS');
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
        throw new Error('[TELEGRAM_IMAGE_URL_FORBIDDEN] Local image hosts are not allowed');
    }
    if (net.isIP(hostname)) {
        const privateAddress = hostname === '::1'
            || hostname.startsWith('fc') || hostname.startsWith('fd')
            || hostname.startsWith('fe8') || hostname.startsWith('fe9')
            || hostname.startsWith('fea') || hostname.startsWith('feb')
            || /^127\./.test(hostname) || /^10\./.test(hostname) || /^169\.254\./.test(hostname)
            || /^192\.168\./.test(hostname) || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname);
        if (privateAddress) throw new Error('[TELEGRAM_IMAGE_URL_FORBIDDEN] Private image hosts are not allowed');
    }
    return parsed;
}

export async function loadTelegramRemoteImage(rawUrl: string, fetchImpl: typeof fetch = fetch) {
    const parsed = assertSafeRemoteImageUrl(rawUrl);
    const response = await fetchImpl(parsed, {
        redirect: 'error',
        signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) throw new Error(`[TELEGRAM_IMAGE_FETCH_FAILED] Image server returned ${response.status}`);
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
    if (!contentType.startsWith('image/')) throw new Error('[TELEGRAM_IMAGE_TYPE_INVALID] Approved asset is not an image');
    const declaredSize = Number(response.headers.get('content-length') || 0);
    if (declaredSize > MAX_TELEGRAM_IMAGE_BYTES) throw new Error('[TELEGRAM_IMAGE_TOO_LARGE] Approved asset exceeds 10 MB');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_TELEGRAM_IMAGE_BYTES) {
        throw new Error('[TELEGRAM_IMAGE_TOO_LARGE] Approved asset is empty or exceeds 10 MB');
    }
    const extension = contentType === 'image/png' ? 'png'
        : contentType === 'image/webp' ? 'webp'
            : contentType === 'image/gif' ? 'gif' : 'jpg';
    return new CustomFile(`approved-visual.${extension}`, buffer.length, '', buffer);
}

export async function loadTelegramRemoteMedia(rawUrl: string, fetchImpl: typeof fetch = fetch) {
    const parsed = assertSafeRemoteImageUrl(rawUrl);
    const response = await fetchImpl(parsed, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`[TELEGRAM_MEDIA_FETCH_FAILED] Media server returned ${response.status}`);
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
    if (contentType.startsWith('image/')) return loadTelegramRemoteImage(rawUrl, fetchImpl);
    if (contentType !== 'video/mp4') throw new Error('[TELEGRAM_MEDIA_TYPE_INVALID] Approved asset is not an image or MP4 video');
    const declaredSize = Number(response.headers.get('content-length') || 0);
    if (declaredSize > MAX_TELEGRAM_VIDEO_BYTES) throw new Error('[TELEGRAM_VIDEO_TOO_LARGE] Approved video exceeds 50 MB');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_TELEGRAM_VIDEO_BYTES || buffer.subarray(4, 8).toString('ascii') !== 'ftyp') {
        throw new Error('[TELEGRAM_VIDEO_INVALID] Approved video is empty, oversized or not MP4');
    }
    return new CustomFile('approved-video.mp4', buffer.length, '', buffer);
}


export class TelegramClientService {
    private client: TelegramClient | null = null;
    private activeProjectId: number | null = null;
    private sessionString: string = "";
    private apiId: number = 0;
    private apiHash: string = "";
    private phoneNumber: string = "";

    constructor() { }

    async inspectSessionTarget(projectId: number) {
        const account = await prisma.telegramAccount.findFirst({
            where: { project_id: projectId, is_active: true },
            orderBy: { id: 'asc' },
            select: { id: true, project_id: true, phone_number: true, is_active: true }
        });
        if (!account) {
            return {
                configured: false,
                project_id: projectId,
                account_id: null,
                phone_hint: null,
                reason_code: 'project_session_missing',
                reason: 'No active Telegram account session found for this project'
            };
        }
        const digits = String(account.phone_number || '').replace(/\D/g, '');
        return {
            configured: true,
            project_id: account.project_id,
            account_id: account.id,
            phone_hint: digits ? `***${digits.slice(-4)}` : null,
            reason_code: null,
            reason: null
        };
    }

    /**
     * Initialize client with data from DB for a specific project
     */
    async init(projectId: number = 1) {
        // @ts-ignore
        const account = await prisma.telegramAccount.findFirst({
            where: { project_id: projectId, is_active: true },
            orderBy: { id: 'asc' }
        });

        if (!account) {
            console.log(`[TelegramClient] No active account found for project ${projectId}`);
            return false;
        }

        if (!telegramAccountSecretsAreEncrypted(account)) {
            console.warn(`[TelegramClient] Legacy plaintext credentials detected for project ${projectId}; run telegram:encrypt-existing`);
        }
        const secrets = decryptTelegramAccountSecrets(account);
        this.sessionString = secrets.session_string;
        this.apiId = account.api_id;
        this.apiHash = secrets.api_hash;
        this.phoneNumber = account.phone_number;
        this.client = null;
        this.activeProjectId = null;

        try {
            this.client = new TelegramClient(
                new StringSession(this.sessionString),
                this.apiId,
                this.apiHash,
                { connectionRetries: 5 }
            );

            // Connect without login if session is valid? 
            // Actually connect() does not trigger interactive login if session is present.
            await this.client.connect();
            this.activeProjectId = projectId;
            console.log(`[TelegramClient] Connected as ${telegramPhoneHint(this.phoneNumber)}`);
            return true;
        } catch (e) {
            console.error(`[TelegramClient] Failed to connect:`, e);
            return false;
        }
    }

    async getClient(projectId: number = 1): Promise<TelegramClient | null> {
        if (!this.client || this.activeProjectId !== projectId) {
            const success = await this.init(projectId);
            if (!success) return null;
        }
        return this.client;
    }

    /**
     * Read-only exact-text scan of recent channel history. It never sends,
     * edits, deletes, forwards, reacts to, or marks a message as published.
     */
    async searchExactTextHistory(params: {
        projectId: number;
        target: string;
        expectedText: string;
        limit?: number;
    }): Promise<{
        status: 'found' | 'not_found' | 'ambiguous' | 'session_unavailable';
        reasonCode?: string;
        matches: Array<{ messageId: number; publicUrl: string; publishedAt: string; textSha256: string }>;
    }> {
        const session = await this.inspectSessionTarget(params.projectId);
        if (!session.configured) return { status: 'session_unavailable', reasonCode: session.reason_code || 'project_session_missing', matches: [] };
        let client: TelegramClient | null;
        try {
            client = await this.getClient(params.projectId);
        } catch {
            return { status: 'session_unavailable', reasonCode: 'project_session_decryption_failed', matches: [] };
        }
        if (!client) return { status: 'session_unavailable', reasonCode: 'project_session_connect_failed', matches: [] };
        const username = params.target.trim().replace(/^@/, '');
        if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) throw new Error('[TELEGRAM_HISTORY_TARGET_INVALID]');
        let entity: any;
        try {
            entity = await client.getEntity(`@${username}`);
        } catch {
            return { status: 'session_unavailable', reasonCode: 'channel_access_unavailable', matches: [] };
        }
        const normalize = (value: string) => value.replace(/\r/g, '').replace(/[\u00a0\u202f]/g, ' ')
            .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n\n').trim();
        const expected = normalize(params.expectedText);
        const textSha256 = createHash('sha256').update(expected).digest('hex');
        const max = Math.min(Math.max(params.limit || 500, 1), 1000);
        const matches: Array<{ messageId: number; publicUrl: string; publishedAt: string; textSha256: string }> = [];
        let offsetId = 0;
        let scanned = 0;
        while (offsetId >= 0 && matches.length < 2 && scanned < max) {
            const pageLimit = Math.min(100, max - scanned);
            const page: any[] = await client.getMessages(entity, { limit: pageLimit, offsetId });
            if (!page.length) break;
            scanned += page.length;
            for (const message of page) {
                const messageId = Number(message?.id);
                if (Number.isSafeInteger(messageId) && messageId > 0 && normalize(String(message?.message || '')) === expected) {
                    const unixSeconds = Number(message?.date);
                    matches.push({
                        messageId,
                        publicUrl: `https://t.me/${username}/${messageId}`,
                        publishedAt: Number.isFinite(unixSeconds) ? new Date(unixSeconds * 1000).toISOString() : new Date(0).toISOString(),
                        textSha256
                    });
                }
            }
            if (page.length < pageLimit) break;
            const nextOffset = Number(page[page.length - 1]?.id);
            if (!Number.isSafeInteger(nextOffset) || nextOffset <= 0 || nextOffset === offsetId) break;
            offsetId = nextOffset;
        }
        return { status: matches.length === 1 ? 'found' : matches.length > 1 ? 'ambiguous' : 'not_found', matches };
    }

    async publishPersonalStory(params: {
        projectId: number;
        caption: string;
        imageUrl: string;
        idempotencyKey: string;
        mediaMetadata?: { mimeType: 'video/mp4'; width: number; height: number; durationSeconds: number };
        nativeLink?: TelegramStoryNativeLink;
    }): Promise<{ storyId: number; publicLink: string | null }> {
        const client = await this.getClient(params.projectId);
        if (!client) throw new Error('[MTPROTO_UNAVAILABLE] Telegram Client is not initialized');

        const peer = new Api.InputPeerSelf();
        const allowed = await client.invoke(new Api.stories.CanSendStory({ peer }));
        if (!allowed) throw new Error('[TELEGRAM_STORY_NOT_ALLOWED] The authorized profile cannot publish a story now');

        const remoteMedia = await loadTelegramRemoteMedia(params.imageUrl);
        const uploaded = await client.uploadFile({ file: remoteMedia, workers: 1 });
        const isVideo = remoteMedia.name.toLowerCase().endsWith('.mp4');
        const document = isVideo ? getAttributes(remoteMedia, { supportsStreaming: true }) : null;
        if (document && params.mediaMetadata) {
            document.attrs = document.attrs.filter(attribute => !(attribute instanceof Api.DocumentAttributeVideo));
            document.attrs.push(new Api.DocumentAttributeVideo({
                duration: params.mediaMetadata.durationSeconds,
                w: params.mediaMetadata.width,
                h: params.mediaMetadata.height,
                supportsStreaming: true
            }));
            document.mimeType = params.mediaMetadata.mimeType;
        }
        const digest = createHash('sha256').update(params.idempotencyKey).digest('hex').slice(0, 15);
        const randomId = bigInt(digest, 16);
        const [caption, entities] = MarkdownParser.parse(params.caption.trim());
        const mediaAreas = buildTelegramStoryMediaAreas(params.nativeLink);
        const result: any = await client.invoke(new Api.stories.SendStory({
            peer,
            media: document
                ? new Api.InputMediaUploadedDocument({ file: uploaded, mimeType: document.mimeType,
                    attributes: document.attrs, nosoundVideo: false })
                : new Api.InputMediaUploadedPhoto({ file: uploaded }),
            caption,
            entities,
            mediaAreas,
            privacyRules: [new Api.InputPrivacyValueAllowAll()],
            randomId,
            period: 86400
        }));
        const idUpdate = result?.updates?.find((update: any) => update instanceof Api.UpdateStoryID);
        const storyId = Number(idUpdate?.id);
        if (!Number.isInteger(storyId) || storyId <= 0) {
            throw new Error('[TELEGRAM_STORY_IDENTITY_MISSING] Telegram did not return a story ID');
        }

        const readback: any = await client.invoke(new Api.stories.GetStoriesByID({ peer, id: [storyId] }));
        if (!Array.isArray(readback?.stories) || !readback.stories.some((story: any) => Number(story?.id) === storyId)) {
            throw new Error('[TELEGRAM_STORY_READBACK_FAILED] The posted story was not found on the personal profile');
        }

        let publicLink: string | null = null;
        try {
            const exported: any = await client.invoke(new Api.stories.ExportStoryLink({ peer, id: storyId }));
            publicLink = typeof exported?.link === 'string' && exported.link.trim() ? exported.link.trim() : null;
        } catch (error) {
            console.warn(`[TelegramClient] Story ${storyId} was confirmed but its share link could not be exported`, error);
        }
        return { storyId, publicLink };
    }

    /**
     * Publish a post to a channel/chat
     * @param target which could be a username, phone number, or chat ID
     */
    async publishPost(projectId: number, target: string | number, text: string, imageUrl?: string | null, scheduleDate?: Date, postId?: number, requestHost?: string, options: { forceMediaUpload?: boolean } = {}) {
        const client = await this.getClient(projectId);
        if (!client) {
            throw new Error("Telegram Client not initialized or no account found.");
        }

        // Resolve target if it's a string ID like "-100123..."
        let entity: any = target;
        try {
            if (typeof target === 'string' && (target.startsWith('-100') || !isNaN(Number(target)))) {
                // It's likely an ID. gram.js usually prefers BigInt for IDs or resolving entities.
                // However, getting entity by ID often works if it's in cache or we force fetch.
                // For now, let's try passing as is, or converting to BigInt if needed.
                // GramJS handles strings like usernames ok.
                // IDs are tricky.
                try {
                    // Try getting entity by string ID directly
                    entity = await client.getEntity(target);
                } catch (e) {
                    // If failed, and it looks like an ID, try as generic input (gram.js usually parses strings ok)
                    if (/^-?\d+$/.test(target)) {
                        // Some versions want types.long or BigInt, but native bigint can mismatch types.
                        // We try passing as string or number if within safe range, or any-cast if needed.
                        try {
                            entity = await client.getEntity(target);
                        } catch (e2) {
                            // Last resort, cast to any to try native bigint or specialized type
                            // @ts-ignore
                            entity = await client.getEntity(BigInt(target));
                        }
                    }
                }
            } else {
                entity = await client.getEntity(target);
            }
        } catch (e) {
            console.error(`[TelegramClient] Failed to resolve entity ${target}:`, e);
            throw new Error(`Could not access channel: ${target}`);
        }

        // Construct public URL for image preview if needed
        let publicImageUrl = imageUrl;
        if (imageUrl && !imageUrl.startsWith('http') && postId) {
            const baseHost = requestHost || process.env.RAILWAY_PUBLIC_DOMAIN || process.env.PUBLIC_URL || process.env.APP_URL;
            if (baseHost) {
                const domain = baseHost.startsWith('http') ? baseHost : `https://${baseHost}`;
                publicImageUrl = `${domain}/public/posts/${postId}/image`;
            }
        }

        let tempFilePath: string | undefined;

        try {
            let result;

            if (imageUrl) {
                // Determine file source
                let fileSource: any;
                if (imageUrl.startsWith('data:')) {
                    const base64Data = imageUrl.split(',')[1];
                    const buffer = Buffer.from(base64Data, 'base64');
                    const uploadDir = path.join(__dirname, '../../uploads');
                    if (!fs.existsSync(uploadDir)) {
                        fs.mkdirSync(uploadDir, { recursive: true });
                    }
                    tempFilePath = path.join(uploadDir, `temp_${Date.now()}.jpg`);
                    fs.writeFileSync(tempFilePath, buffer);
                    fileSource = tempFilePath;
                } else if (imageUrl.startsWith('http')) {
                    fileSource = options.forceMediaUpload
                        ? await loadTelegramRemoteMedia(imageUrl)
                        : imageUrl;
                } else if (imageUrl.startsWith('/uploads/')) {
                    const { safeResolveUploadPath } = require('../utils/path_safety');
                    const localPath = safeResolveUploadPath(imageUrl, { requireImageExtension: true });
                    if (localPath && fs.existsSync(localPath)) {
                        fileSource = localPath; // Uploading local path works in gramjs
                    }
                }

                const uploadedVideoOptions = telegramUploadedVideoOptions(fileSource);
                let scheduleTime: number | undefined;
                if (scheduleDate) {
                    scheduleTime = Math.floor(scheduleDate.getTime() / 1000);
                }

                if (!fileSource) {
                    // Fallback to text only if image fails? Or Error?
                    console.warn(`[TelegramClient] Image source invalid: ${imageUrl}. Sending text only.`);
                    result = await client.sendMessage(entity, {
                        message: text,
                        schedule: scheduleTime
                    });
                } else {
                    const CAPTION_LIMIT = 1024;
                    console.log(`[TelegramClient] Text length: ${text.length}, CAPTION_LIMIT: ${CAPTION_LIMIT}, hasImageUrl: ${!!imageUrl}`);

                    if (text.length > CAPTION_LIMIT) {
                        console.log(`[TelegramClient] Text exceeds CAPTION_LIMIT (${text.length} > ${CAPTION_LIMIT}). Splitting logic triggered.`);

                        if (!options.forceMediaUpload && publicImageUrl && publicImageUrl.startsWith('http')) {
                            console.log(`[TelegramClient] imageUrl is HTTP URL (resolved: ${publicImageUrl}). Attempting invisible char trick for web preview instead of file upload.`);
                            // Use invisible markdown link trick to generate web preview for large images.
                            // GramJS's markdown parser doesn't detect [text](url) properly, so we parse manually
                            // and inject the URL entity at offset 0.
                            const invisibleChar = '\u200B';
                            const [parsedText, entities] = MarkdownParser.parse(invisibleChar + text);
                            entities.unshift(new Api.MessageEntityTextUrl({
                                offset: 0,
                                length: 1,
                                url: publicImageUrl
                            }));

                            result = await client.sendMessage(entity, {
                                message: parsedText,
                                formattingEntities: entities,
                                schedule: scheduleTime
                            });
                            console.log(`[TelegramClient] Message sent via invisible URL trick. Sent length: ${parsedText.length}`);
                        } else {
                            console.log(`[TelegramClient] imageUrl is local file or data URI, cannot use URL preview trick. Attempting to send as single message...`);

                            try {
                                result = await client.sendMessage(entity, {
                                    message: text,
                                    file: fileSource,
                                    ...uploadedVideoOptions,
                                    parseMode: "markdown",
                                    schedule: scheduleTime
                                });
                                console.log(`[TelegramClient] Sent as single large message successfully.`);
                            } catch (clientSendErr: any) {
                                if (clientSendErr.message && clientSendErr.message.includes('MEDIA_CAPTION_TOO_LONG')) {
                                    console.log(`[TelegramClient] User lacks Premium or limits exceeded. Triggering manual chunk splitting.`);
                                    // Need to split for local files
                                    let splitIndex = text.lastIndexOf('\n', CAPTION_LIMIT);
                                    if (splitIndex === -1 || splitIndex < CAPTION_LIMIT * 0.5) {
                                        splitIndex = text.lastIndexOf(' ', CAPTION_LIMIT);
                                    }
                                    if (splitIndex === -1) splitIndex = CAPTION_LIMIT;

                                    console.log(`[TelegramClient] First chunk splitIndex selected at: ${splitIndex}`);
                                    const caption = text.substring(0, splitIndex);
                                    let remainder = text.substring(splitIndex).trim();

                                    console.log(`[TelegramClient] Sending first chunk with media. Caption length: ${caption.length}`);
                                    const firstMsg = await client.sendMessage(entity, {
                                        message: caption,
                                        file: fileSource,
                                        ...uploadedVideoOptions,
                                        parseMode: "markdown",
                                        schedule: scheduleTime
                                    });

                                    // Send remaining chunks
                                    const MAX_LENGTH = 4090;
                                    let chunkCounter = 1;
                                    while (remainder.length > 0) {
                                        let chunk = remainder.substring(0, MAX_LENGTH);
                                        const lastNewline = chunk.lastIndexOf('\n');
                                        if (lastNewline > MAX_LENGTH * 0.8) {
                                            chunk = remainder.substring(0, lastNewline);
                                        }
                                        console.log(`[TelegramClient] Sending remainder chunk ${chunkCounter}. Chunk length: ${chunk.length}`);
                                        result = await client.sendMessage(entity, {
                                            message: chunk,
                                            parseMode: "markdown",
                                            schedule: scheduleTime
                                        });
                                        chunkCounter++;
                                        remainder = remainder.substring(chunk.length).trim();
                                    }
                                    console.log(`[TelegramClient] Completed manual chunking. Total remainder chunks sent: ${chunkCounter - 1}`);
                                } else {
                                    throw clientSendErr;
                                }
                            }
                        }
                    } else {
                        console.log(`[TelegramClient] Text length within CAPTION_LIMIT (${text.length} <= ${CAPTION_LIMIT}). Sending one single message with media.`);
                        // Regular message with media
                        result = await client.sendMessage(entity, {
                            message: text,
                            file: fileSource,
                            ...uploadedVideoOptions,
                            parseMode: "markdown",
                            schedule: scheduleTime
                        });
                    }
                }

            } else {
                console.log(`[TelegramClient] No image provided. Target text length: ${text.length}. Sending text-only message.`);
                // Text only
                let scheduleTime: number | undefined;
                if (scheduleDate) {
                    scheduleTime = Math.floor(scheduleDate.getTime() / 1000);
                }

                result = await client.sendMessage(entity, {
                    message: text,
                    parseMode: "markdown",
                    schedule: scheduleTime
                });
                console.log(`[TelegramClient] Text-only message sent successfully.`);
            }

            return result;
        } catch (e: any) {
            console.error(`[TelegramClient] Publish error:`, e);

            if (e.seconds) {
                // FloodWaitError handling
                throw new Error(`FLOOD_WAIT_${e.seconds}`); // Throw specific error to be caught by caller
            }
            throw e;
        } finally {
            if (tempFilePath && fs.existsSync(tempFilePath)) {
                try {
                    fs.unlinkSync(tempFilePath);
                } catch (cleanupErr) {
                    console.error(`[TelegramClient] Failed to cleanup temp file:`, cleanupErr);
                }
            }
        }
    }

    // Helper to generate session string (login flow)
    static async generateSession(apiId: number, apiHash: string, phone: string, codeCb: () => Promise<string>, passwordCb: () => Promise<string>): Promise<string> {
        const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 5 });
        await client.start({
            phoneNumber: phone,
            password: async () => await passwordCb(),
            phoneCode: async () => await codeCb(),
            onError: (err) => console.log(err),
        });
        const session = client.session.save() as unknown as string; // Casting because return type might be mismatched in types
        await client.disconnect();
        return session;
    }

    /**
     * Fetches metrics (views, forwards/reposts, reactions) for a specific Telegram message via MTProto.
     * Note: This requires the client to be a member of the channel or chat.
     * @param projectId The project ID (to get correct session)
     * @param target The channel ID or username
     * @param messageId The telegram message ID
     */
    async getMetrics(projectId: number, target: string | number, messageId: number): Promise<any> {
        const client = await this.getClient(projectId);
        if (!client) {
            console.warn(`[TelegramClient] Cannot fetch metrics. Client not initialized for project: ${projectId}`);
            return null;
        }

        try {
            // First resolve entity
            let entity: any = target;
            if (typeof target === 'string' && (target.startsWith('-100') || !isNaN(Number(target)))) {
                try {
                    entity = await client.getEntity(target);
                } catch (e) {
                    if (/^-?\d+$/.test(target)) {
                        // @ts-ignore
                        entity = await client.getEntity(BigInt(target));
                    }
                }
            } else {
                entity = await client.getEntity(target);
            }

            // Fetch the specific message
            // getMessages returns an array of messages
            const messages = await client.getMessages(entity, {
                ids: [messageId]
            });

            if (!messages || messages.length === 0 || !messages[0]) {
                console.log(`[TelegramClient] Message ${messageId} not found in ${target}`);
                return null;
            }

            const message = messages[0];

            // Parse Views and Forwards 
            const views = typeof message.views === 'number' ? message.views : 0;
            const forwards = typeof message.forwards === 'number' ? message.forwards : 0;

            // Parse Reactions (Likes, Comments equivalent)
            let reactionsCount = 0;
            if (message.reactions && message.reactions.results) {
                for (const reaction of message.reactions.results) {
                    reactionsCount += reaction.count || 0;
                }
            }

            // Telegram Channels can have discussion groups (comments) - message.replies
            const commentsCount = message.replies?.replies || 0;

            return {
                views: views,
                likes: reactionsCount,    // Grouping all reactions under "likes" or "reactions"
                comments: commentsCount,
                reposts: forwards,
                retrieved_at: new Date().toISOString()
            };

        } catch (err: any) {
            console.error(`[TelegramClient] Failed to get metrics for message ${messageId}:`, err);
            return null;
        }
    }
}

export default new TelegramClientService();
