import { createHash, randomUUID } from 'node:crypto';
import { resolveEffectiveChannelConfig } from '../utils/channel.utils';

export interface DzenRemoteDeliveryConfig {
    endpoint: string;
    bearerToken: string;
    installationId: string;
    projectId: number;
    accountId: string;
}

export interface DzenRemoteDeliveryParams {
    projectId: number;
    taskId: number;
    channel: { id?: number; type?: string; config?: Record<string, unknown> };
    placement?: 'article' | 'post';
    title?: string;
    text: string;
    imageUrl?: string;
    idempotencyKey: string;
    revision?: number;
    attemptId?: number;
}

export interface DzenRemoteDeliveryResult {
    adapter: 'dzen';
    deliveryMethod: 'dzen_remote_adapter';
    publishedLink: string;
    metrics: {
        dzen_account_id: string;
        dzen_object_id: string;
        dzen_installation_id: string;
        dzen_published_at: string;
    };
}

type FetchLike = typeof fetch;

const TOKEN_RE = /^[a-zA-Z0-9._:-]{1,160}$/;
const DZEN_ID_RE = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_DZEN_ENVELOPE_BYTES = 65536;
const MAX_TITLE_CHARS = 1000;
const MAX_BODY_CHARS = 50000;

function isSafeHttpsEndpoint(raw: string): boolean {
    try {
        const u = new URL(raw);
        return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.pathname.length > 0;
    } catch {
        return false;
    }
}

export function extractNormalizedDzenAccountId(config: Record<string, unknown> | null | undefined): string | null {
    if (!config || typeof config !== 'object') return null;
    const topLevel = resolveEffectiveChannelConfig('dzen', config);
    const raw = topLevel.raw_account && typeof topLevel.raw_account === 'object'
        ? (topLevel.raw_account as Record<string, unknown>)
        : {};
    const candidate = raw.channel_id ?? topLevel.channel_id ?? topLevel.publisher_id ?? topLevel.vk_id ?? null;
    if (candidate === null || candidate === undefined) return null;
    const text = String(candidate).trim();
    return DZEN_ID_RE.test(text) ? text : null;
}

export function resolveDzenRemoteDeliveryConfig(
    env: Record<string, string | undefined> = process.env
): DzenRemoteDeliveryConfig | null {
    const endpoint = env.DZEN_DELIVERY_ENDPOINT?.trim() || '';
    const bearerToken = env.DZEN_DELIVERY_BEARER_TOKEN?.trim() || '';
    const installationId = env.DZEN_DELIVERY_INSTALLATION_ID?.trim() || '';
    const rawProjectId = env.DZEN_DELIVERY_PROJECT_ID?.trim() || '';
    const accountId = env.DZEN_DELIVERY_ACCOUNT_ID?.trim() || '';

    if (!endpoint || !bearerToken || !installationId || !rawProjectId || !accountId) return null;
    if (!isSafeHttpsEndpoint(endpoint)) return null;
    if (!TOKEN_RE.test(installationId)) return null;
    const projectId = Number(rawProjectId);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) return null;
    if (!DZEN_ID_RE.test(accountId)) return null;

    return { endpoint, bearerToken, installationId, projectId, accountId };
}

export function isDzenRemoteDeliveryReady(
    projectId: number,
    channelConfig: Record<string, unknown> | null | undefined,
    env: Record<string, string | undefined> = process.env
): boolean {
    const cfg = resolveDzenRemoteDeliveryConfig(env);
    if (!cfg) return false;
    if (cfg.projectId !== projectId) return false;
    const accountId = extractNormalizedDzenAccountId(channelConfig);
    return accountId === cfg.accountId;
}

function canonicalPayloadJson(payload: Record<string, string>): string {
    const ordered: Record<string, string> = {};
    for (const k of Object.keys(payload).sort()) {
        ordered[k] = payload[k];
    }
    return JSON.stringify(ordered);
}

function positiveIntOrFallback(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export async function deliverDzenViaRemoteAdapter(
    params: DzenRemoteDeliveryParams,
    options?: {
        env?: Record<string, string | undefined>;
        fetchImpl?: FetchLike;
        nowMs?: () => number;
    }
): Promise<DzenRemoteDeliveryResult> {
    const env = options?.env ?? process.env;
    const config = resolveDzenRemoteDeliveryConfig(env);
    if (!config) {
        throw new Error('[DZEN_REMOTE_DELIVERY_NOT_CONFIGURED] Independent remote Dzen adapter is not configured');
    }

    const accountId = extractNormalizedDzenAccountId(params.channel?.config);
    if (params.projectId !== config.projectId || accountId !== config.accountId) {
        throw new Error('[DZEN_REMOTE_DELIVERY_SCOPE_MISMATCH] Channel scope does not match pinned remote Dzen installation');
    }

    const title = typeof params.title === 'string' ? params.title.trim() : '';
    const text = typeof params.text === 'string' ? params.text.trim() : '';
    const imageUrl = typeof params.imageUrl === 'string' && params.imageUrl.trim() ? params.imageUrl.trim() : undefined;
    const placement: 'article' | 'post' = params.placement
        ?? (params.channel?.type === 'zen_article' || title ? 'article' : 'post');

    if (placement === 'article' && (!title || title.length > MAX_TITLE_CHARS)) {
        throw new Error('[DZEN_TITLE_REQUIRED] Dzen article publication requires a non-empty title within 1000 characters');
    }
    if (!text || text.length > MAX_BODY_CHARS) {
        throw new Error('[DZEN_TEXT_REQUIRED] Dzen publication text must be non-empty and within 50000 characters');
    }
    if (imageUrl && !isSafeHttpsEndpoint(imageUrl)) {
        throw new Error('[DZEN_IMAGE_URL_INVALID] Dzen imageUrl must be a valid HTTPS URL');
    }

    const payload: Record<string, string> = { placement, text };
    if (title) payload.title = title;
    if (imageUrl) payload.imageUrl = imageUrl;

    const packageDigest = createHash('sha256').update(canonicalPayloadJson(payload), 'utf8').digest('hex');
    const nowMs = options?.nowMs ? options.nowMs() : Date.now();
    const taskId = positiveIntOrFallback(params.taskId, 1);
    const attemptId = positiveIntOrFallback(params.attemptId, taskId);
    const revision = positiveIntOrFallback(params.revision, 1);
    const requestId = `planner-${params.projectId}-${taskId}-${nowMs}`.slice(0, 160);
    const key = String(params.idempotencyKey || requestId).trim().slice(0, 200);

    const packet = {
        protocol: 'planner-delivery/1' as const,
        requestId,
        operation: 'deliver' as const,
        binding: {
            projectId: config.projectId,
            provider: 'dzen' as const,
            accountId: config.accountId,
            installationId: config.installationId,
            taskId,
            attemptId,
            jobId: randomUUID(),
            workItemId: null,
            generation: 1,
            revision,
            packageDigest,
            manifest: `dzen-planner-task-${taskId}`,
            key,
        },
        issuedAt: new Date(nowMs - 2000).toISOString(),
        expiresAt: new Date(nowMs + 175000).toISOString(),
        payload,
    };

    const serializedPacket = JSON.stringify(packet);
    if (Buffer.byteLength(serializedPacket, 'utf8') > MAX_DZEN_ENVELOPE_BYTES) {
        throw new Error('[DZEN_REMOTE_DELIVERY_SIZE_EXCEEDED] Dzen delivery envelope exceeds 65536-byte limit');
    }

    const fetchImpl = options?.fetchImpl ?? fetch;
    let response: Response;
    try {
        response = await fetchImpl(config.endpoint, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${config.bearerToken}`,
            },
            body: serializedPacket,
            redirect: 'error',
            signal: AbortSignal.timeout(185_000),
        });
    } catch (error: unknown) {
        const reason = error instanceof Error ? error.name : 'network_error';
        throw new Error(`[DZEN_REMOTE_DELIVERY_TRANSPORT_FAILED] Remote Dzen adapter unreachable (${reason})`);
    }

    let body: Record<string, unknown> | null = null;
    try {
        body = (await response.json()) as Record<string, unknown>;
    } catch {
        body = null;
    }

    if (response.status === 401 || response.status === 403) {
        throw new Error(`[DZEN_REMOTE_DELIVERY_UNAUTHORIZED] Remote Dzen adapter rejected credentials (HTTP ${response.status})`);
    }
    if (response.status === 409) {
        const code = typeof body?.code === 'string' ? body.code : 'blocked';
        throw new Error(`[DZEN_REMOTE_DELIVERY_BLOCKED] Remote Dzen adapter blocked delivery (${code})`);
    }
    if (body?.state === 'failed_before_submit') {
        const reason = typeof body?.reason === 'string' && /^[A-Z0-9_]{1,40}$/.test(body.reason) ? body.reason : 'RPD_PRE_SUBMIT_FAILED';
        throw new Error(`[DZEN_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:${reason}] Remote Dzen adapter failed before provider mutation`);
    }
    if (!response.ok || body?.state !== 'custody_acknowledged') {
        const state = typeof body?.state === 'string' ? body.state : `http_${response.status}`;
        const code = typeof body?.code === 'string' ? `:${body.code}` : '';
        throw new Error(`[DZEN_REMOTE_DELIVERY_FAILED] Remote Dzen adapter did not acknowledge custody (${state}${code})`);
    }

    const receipt = body.receipt && typeof body.receipt === 'object'
        ? (body.receipt as Record<string, unknown>)
        : null;
    const objectId = typeof receipt?.objectId === 'string' ? receipt.objectId : '';
    const publicUrl = typeof receipt?.publicUrl === 'string' ? receipt.publicUrl : '';
    const publishedAt = typeof receipt?.publishedAt === 'string' ? receipt.publishedAt : new Date(nowMs).toISOString();
    const expectedUrl = `https://dzen.ru/a/${objectId}`;

    if (!DZEN_ID_RE.test(objectId) || publicUrl !== expectedUrl) {
        throw new Error('[DZEN_REMOTE_DELIVERY_RECEIPT_INVALID] Remote Dzen adapter returned invalid publication receipt');
    }

    return {
        adapter: 'dzen',
        deliveryMethod: 'dzen_remote_adapter',
        publishedLink: publicUrl,
        metrics: {
            dzen_account_id: config.accountId,
            dzen_object_id: objectId,
            dzen_installation_id: config.installationId,
            dzen_published_at: publishedAt,
        },
    };
}
