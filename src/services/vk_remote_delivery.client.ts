import {deliveryTraceId,traceEventSchema,boundaryEventSchema,boundedRemoteJson,RemotePublicationError,type PublicationBoundaryEvent} from './publication_trace';
import {deliveryCode} from './publication_trace_contract';
import { createHash, randomUUID } from 'node:crypto';
import { resolveEffectiveChannelConfig } from '../utils/channel.utils';

export interface VkRemoteDeliveryConfig {
    endpoint: string;
    bearerToken: string;
    installationId: string;
    projectId: number;
    accountId: string;
}

export interface VkRemoteDeliveryParams {
    projectId: number;
    taskId: number;
    channel: { id?: number; config?: Record<string, unknown> };
    text: string;
    imageUrl?: string;
    videoUrl?: string;
    placement?: 'feed' | 'clip';
    idempotencyKey: string;
    revision?: number;
    attemptId?: number;
}

export interface VkRemoteDeliveryResult {
    adapter: 'vk';
    deliveryMethod: 'vk_remote_adapter';
    publishedLink: string;
    traceId?:string;
    diagnostic?:import('./publication_trace').DeliveryDiagnostic;
    metrics: {
        vk_owner_id: string;
        vk_post_id: string;
        vk_object_id: string;
        vk_installation_id: string;
        vk_published_at: string;
    };
}

type FetchLike = typeof fetch;

const TOKEN_RE = /^[a-zA-Z0-9._:-]{1,160}$/;
const VK_COMMUNITY_ID_RE = /^-[1-9]\d{0,18}$/;
const VK_OBJECT_ID_RE = /^(?:clip)?(-\d+)_(\d+)$/;

function isSafeHttpsEndpoint(raw: string): boolean {
    try {
        const u = new URL(raw);
        return u.protocol === 'https:' && !u.username && !u.password && u.pathname.length > 0;
    } catch {
        return false;
    }
}

export function extractNormalizedVkAccountId(config: Record<string, unknown> | null | undefined): string | null {
    if (!config || typeof config !== 'object') return null;
    const topLevel = resolveEffectiveChannelConfig('vk', config);
    const raw = topLevel.raw_account && typeof topLevel.raw_account === 'object'
        ? (topLevel.raw_account as Record<string, unknown>)
        : {};
    const candidate = raw.vk_id ?? topLevel.vk_id ?? null;
    if (candidate === null || candidate === undefined) return null;
    const text = String(candidate).trim();
    return VK_COMMUNITY_ID_RE.test(text) ? text : null;
}

export function resolveVkRemoteDeliveryConfig(
    env: Record<string, string | undefined> = process.env
): VkRemoteDeliveryConfig | null {
    const endpoint = env.VK_DELIVERY_ENDPOINT?.trim() || '';
    const bearerToken = env.VK_DELIVERY_BEARER_TOKEN?.trim() || '';
    const installationId = env.VK_DELIVERY_INSTALLATION_ID?.trim() || '';
    const rawProjectId = env.VK_DELIVERY_PROJECT_ID?.trim() || '10';
    const accountId = env.VK_DELIVERY_ACCOUNT_ID?.trim() || '-240051152';

    if (!endpoint || !bearerToken || !installationId) return null;
    if (!isSafeHttpsEndpoint(endpoint)) return null;
    if (!TOKEN_RE.test(installationId)) return null;
    const projectId = Number(rawProjectId);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) return null;
    if (!VK_COMMUNITY_ID_RE.test(accountId)) return null;

    return { endpoint, bearerToken, installationId, projectId, accountId };
}

export function isVkRemoteDeliveryReady(
    projectId: number,
    channelConfig: Record<string, unknown> | null | undefined,
    env: Record<string, string | undefined> = process.env
): boolean {
    const cfg = resolveVkRemoteDeliveryConfig(env);
    if (!cfg) return false;
    if (cfg.projectId !== projectId) return false;
    const accountId = extractNormalizedVkAccountId(channelConfig);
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

export async function deliverVkViaRemoteAdapter(
    params: VkRemoteDeliveryParams,
    options?: {
        env?: Record<string, string | undefined>;
        fetchImpl?: FetchLike;
        nowMs?: () => number;
        onTrace?:(event:PublicationBoundaryEvent)=>Promise<void>;
    }
): Promise<VkRemoteDeliveryResult> {
    const env = options?.env ?? process.env;
    const config = resolveVkRemoteDeliveryConfig(env);
    if (!config) {
        throw new Error('[VK_REMOTE_DELIVERY_NOT_CONFIGURED] Independent remote VK adapter is not configured');
    }

    const accountId = extractNormalizedVkAccountId(params.channel?.config);
    if (params.projectId !== config.projectId || accountId !== config.accountId) {
        throw new Error('[VK_REMOTE_DELIVERY_SCOPE_MISMATCH] Channel scope does not match pinned remote VK installation');
    }

    const placement = params.placement === 'clip' ? 'clip' : 'feed';
    const text = typeof params.text === 'string' ? params.text.trim() : '';
    const imageUrl = typeof params.imageUrl === 'string' && params.imageUrl.trim() ? params.imageUrl.trim() : undefined;
    const videoUrl = typeof params.videoUrl === 'string' && params.videoUrl.trim() ? params.videoUrl.trim() : undefined;

    const payload: Record<string, string> = {};
    if (placement === 'clip') {
        if (!videoUrl || !isSafeHttpsEndpoint(videoUrl)) {
            throw new Error('[VK_CLIP_VIDEO_REQUIRED] VK clip publication requires a valid HTTPS videoUrl');
        }
        if (text.length > 4000) {
            throw new Error('[VK_TEXT_REQUIRED] VK clip caption must be within 4000 characters');
        }
        payload.placement = 'clip';
        payload.videoUrl = videoUrl;
        if (text) payload.text = text;
    } else {
        if (!text || text.length > 16000) {
            throw new Error('[VK_TEXT_REQUIRED] VK publication text must be non-empty and within 16000 characters');
        }
        payload.text = text;
        if (imageUrl) payload.imageUrl = imageUrl;
    }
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
            provider: 'vk' as const,
            accountId: config.accountId,
            installationId: config.installationId,
            taskId,
            attemptId,
            jobId: randomUUID(),
            workItemId: null,
            generation: 1,
            revision,
            packageDigest,
            manifest: `vk-planner-task-${taskId}`,
            key,
        },
        issuedAt: new Date(nowMs - 2000).toISOString(),
        expiresAt: new Date(nowMs + 175000).toISOString(),
        payload,
    };

    const traceId=deliveryTraceId(packet.binding),started=Date.now();
    let lastBoundary:PublicationBoundaryEvent|undefined;
    const report=async(event:PublicationBoundaryEvent['event'],httpStatus?:number,diagnostic?:import('./publication_trace').DeliveryDiagnostic,failureCode?:PublicationBoundaryEvent['failureCode']):Promise<void>=>{
        const value=boundaryEventSchema.parse({version:1,traceId,projectId:config.projectId,taskId,at:new Date().toISOString(),event,elapsedMs:Math.max(0,Date.now()-started),...(httpStatus?{httpStatus}:{}),...(diagnostic?{diagnostic}:{}),...(failureCode?{failureCode}:{})});
        lastBoundary=value;
        console.info(JSON.stringify(value));try{await options?.onTrace?.(value);}catch{const failed=boundaryEventSchema.parse({...value,event:'trace_storage_failed',failureCode:'TRACE_STORAGE_UNAVAILABLE'});console.warn(JSON.stringify(failed));throw new RemotePublicationError('[PUBLICATION_TRACE_STORAGE_UNAVAILABLE]',traceId,diagnostic,failed);}
    };
    await report('remote_request');
    const fetchImpl = options?.fetchImpl ?? fetch;
    let response:Response;
    try{
        response=await fetchImpl(config.endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${config.bearerToken}`,'x-publication-trace-id':traceId},body:JSON.stringify(packet),redirect:'error',signal:AbortSignal.timeout(185000)});
    }catch(error:unknown){
        const reason=error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?error.name:'network_error';
        await report('remote_transport_failed',undefined,undefined,reason==='TimeoutError'?'REMOTE_TIMEOUT':reason==='AbortError'?'REMOTE_CANCELLED':'REMOTE_NETWORK');
        throw new RemotePublicationError(`[VK_REMOTE_DELIVERY_TRANSPORT_FAILED] Remote VK adapter unreachable (${reason})`,traceId,undefined,lastBoundary);
    }
    if(response.status===401||response.status===403){await response.body?.cancel();await report('remote_response',response.status);throw new RemotePublicationError(`[VK_REMOTE_DELIVERY_UNAUTHORIZED] Remote VK adapter rejected credentials (HTTP ${response.status})`,traceId,undefined,lastBoundary);}
    let body:Record<string,unknown>;
    try{const parsed=await boundedRemoteJson(response);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('REMOTE_RESPONSE_INVALID');body=parsed as Record<string,unknown>;}
    catch{await report('remote_response_invalid',response.status,undefined,'REMOTE_INVALID_RESPONSE');throw new RemotePublicationError('[VK_REMOTE_DELIVERY_RESPONSE_INVALID]',traceId,undefined,lastBoundary);}
    const checked=traceEventSchema.safeParse(body.diagnostic);
    const diagnostic=checked.success&&checked.data.event==='completed'&&checked.data.traceId===traceId&&checked.data.projectId===config.projectId&&checked.data.taskId===taskId&&checked.data.attemptId===attemptId&&checked.data.provider==='vk'?checked.data:undefined;
    await report('remote_response',response.status,diagnostic);
    const fail=(message:string):never=>{throw new RemotePublicationError(message,traceId,diagnostic,lastBoundary);};
    if(response.status===401||response.status===403)fail(`[VK_REMOTE_DELIVERY_UNAUTHORIZED] Remote VK adapter rejected credentials (HTTP ${response.status})`);
    const knownCode=deliveryCode.safeParse(body.code);const code=knownCode.success?knownCode.data:'blocked';
    if(response.status===409)fail(`[VK_REMOTE_DELIVERY_BLOCKED] Remote VK adapter blocked delivery (${code})`);
    if(body.state==='failed_before_submit'){
        const parsed=deliveryCode.safeParse(body.reason);const reason=parsed.success?parsed.data:'RPD_OPERATION_FAILED';
        fail(`[VK_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:${reason}] Remote VK adapter failed before provider mutation`);
    }
    if(!response.ok||body.state!=='custody_acknowledged'){
        const state=['disabled','blocked','verification_required','receipt_held','custody_acknowledged'].includes(String(body.state))?body.state:`http_${response.status}`;
        fail(`[VK_REMOTE_DELIVERY_FAILED] Remote VK adapter did not acknowledge custody (${state})`);
    }
    const receipt = body.receipt && typeof body.receipt === 'object'
        ? (body.receipt as Record<string, unknown>)
        : null;
    const objectId = typeof receipt?.objectId === 'string' ? receipt.objectId : '';
    const publicUrl = typeof receipt?.publicUrl === 'string' ? receipt.publicUrl : '';
    const publishedAt = typeof receipt?.publishedAt === 'string' ? receipt.publishedAt : new Date(nowMs).toISOString();
    const match = VK_OBJECT_ID_RE.exec(objectId);
    const expectedUrl = placement === 'clip'
        ? `https://vk.com/${objectId}`
        : `https://vk.com/wall${objectId}`;
    const validKind = placement === 'clip' ? objectId.startsWith('clip-') : !objectId.startsWith('clip');
    if (!match || !validKind || publicUrl !== expectedUrl || match[1] !== config.accountId) {
        await report('receipt_invalid',response.status,diagnostic,'REMOTE_INVALID_RECEIPT');
        return fail('[VK_REMOTE_DELIVERY_RECEIPT_INVALID] Remote VK adapter returned invalid publication receipt');
    }

    await report('receipt_verified',response.status,diagnostic);
    return {
        traceId,diagnostic,
        adapter: 'vk',
        deliveryMethod: 'vk_remote_adapter',
        publishedLink: publicUrl,
        metrics: {
            vk_owner_id: match[1],
            vk_post_id: match[2],
            vk_object_id: objectId,
            vk_installation_id: config.installationId,
            vk_published_at: publishedAt,
        },
    };
}

export async function reconcileAbsentVkRemoteTask(
    params: { projectId: number; taskId: number; channelConfig: Record<string, unknown> | null | undefined },
    options?: { env?: Record<string, string | undefined>; fetchImpl?: FetchLike }
): Promise<{ resolved: boolean; previousState: string | null }> {
    const config = resolveVkRemoteDeliveryConfig(options?.env ?? process.env);
    if (!config) throw new Error('[VK_REMOTE_DELIVERY_NOT_CONFIGURED]');
    const accountId = extractNormalizedVkAccountId(params.channelConfig);
    if (params.projectId !== config.projectId || accountId !== config.accountId) {
        throw new Error('[VK_REMOTE_DELIVERY_SCOPE_MISMATCH]');
    }
    const endpoint = new URL(config.endpoint);
    endpoint.pathname = endpoint.pathname.replace(/\/deliver\/?$/, '/reconcile-absent');
    endpoint.search = '';
    endpoint.hash = '';
    if (endpoint.pathname === new URL(config.endpoint).pathname) {
        throw new Error('[VK_REMOTE_RECONCILE_ENDPOINT_UNSUPPORTED]');
    }
    const fetchImpl = options?.fetchImpl ?? fetch;
    const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.bearerToken}` },
        body: JSON.stringify({
            projectId: config.projectId,
            accountId: config.accountId,
            installationId: config.installationId,
            taskId: params.taskId,
            reason: 'owner_confirmed_absent',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
        throw new Error(`[VK_REMOTE_RECONCILE_FAILED_HTTP_${response.status}]`);
    }
    const data = (await response.json()) as { resolved?: unknown; previousState?: unknown };
    return {
        resolved: data.resolved === true,
        previousState: typeof data.previousState === 'string' ? data.previousState : null,
    };
}
