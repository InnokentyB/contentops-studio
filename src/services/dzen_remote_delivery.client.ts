import { createHash, randomUUID } from 'node:crypto';
import { resolveEffectiveChannelConfig } from '../utils/channel.utils';
import {requireVerifiedDzenReceipt,type VerifiedDzenReceipt} from './dzen_verification_contract';
import {RemotePublicationError,boundedRemoteJson,traceEventSchema} from './publication_trace';
import {z} from 'zod';
import {deliveryCode} from './publication_trace_contract';
import {dzenEditorInspectionSchema,DzenEditorInspectionError,dzenRetainedDraftSchema,DzenRetainedDraftError} from './dzen_editor_diagnostic';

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
    jobId?: string;
    imageSha256?: string;
}

export interface DzenRemoteDeliveryResult {
    adapter: 'dzen';
    deliveryMethod: 'dzen_remote_adapter';
    publishedLink: string;
    receipt:VerifiedDzenReceipt;
    traceId:string;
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
        verifyExisting?: boolean;
        continuation?: {protocol:'dzen-pre-submit-continuation/1';authorizationId:number;actorId:string;acceptedPackageHash:string;acceptPossibleBlankDraft:true;originalTraceSha256:string;issuedAt:string;expiresAt:string};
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
    if(imageUrl&&(!params.imageSha256||!/^[a-f0-9]{64}$/.test(params.imageSha256)))throw Error('[DZEN_REMOTE_IMAGE_BINDING_REQUIRED] The approved image SHA-256 is required before delivery; prepare the accepted package.');

    const payload: Record<string, string> = { placement, text };
    if (title) payload.title = title;
    if (imageUrl) payload.imageUrl = imageUrl;
    if(imageUrl&&params.imageSha256)payload.imageSha256=params.imageSha256;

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
        operation: 'deliver_verified' as const,
        binding: {
            projectId: config.projectId,
            provider: 'dzen' as const,
            accountId: config.accountId,
            installationId: config.installationId,
            taskId,
            attemptId,
            jobId: params.jobId??randomUUID(),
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
    const traceId=createHash('sha256').update(JSON.stringify(['projectId','provider','accountId','installationId','taskId','attemptId','jobId','workItemId','generation','revision','packageDigest','manifest','key'].map(key=>packet.binding[key as keyof typeof packet.binding]))).digest('hex').slice(0,32);

    const serializedPacket = JSON.stringify(packet);
    if (Buffer.byteLength(serializedPacket, 'utf8') > MAX_DZEN_ENVELOPE_BYTES) {
        throw new Error('[DZEN_REMOTE_DELIVERY_SIZE_EXCEEDED] Dzen delivery envelope exceeds 65536-byte limit');
    }

    const fetchImpl = options?.fetchImpl ?? fetch;
    let response: Response;
    try {
        const endpoint=options?.verifyExisting?config.endpoint.replace(/\/deliver$/,'/verify-publication'):config.endpoint;
        if(options?.verifyExisting&&endpoint===config.endpoint)throw Error('DZEN_VERIFICATION_ENDPOINT_INVALID');
        response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${config.bearerToken}`,
            },
            body: options?.verifyExisting?JSON.stringify({binding:packet.binding,traceId,payload,...(options.continuation?{continuation:options.continuation}:{})}):serializedPacket,
            redirect: 'error',
            signal: AbortSignal.timeout(185_000),
        });
    } catch (error: unknown) {
        const reason = error instanceof Error&&['Error','TypeError','AbortError','TimeoutError'].includes(error.name) ? error.name : 'network_error';
        throw new RemotePublicationError(`[DZEN_REMOTE_DELIVERY_TRANSPORT_FAILED] Remote Dzen adapter unreachable (${reason}); reconcile the original attempt without another send.`,traceId);
    }

    let body: Record<string, unknown> | null = null;
    try {
        body = z.record(z.string(),z.unknown()).parse(await boundedRemoteJson(response));
    } catch {
        throw new RemotePublicationError('[DZEN_REMOTE_RESPONSE_INVALID] Remote response is invalid or exceeds the bounded size; reconcile the original attempt.',traceId);
    }
    const parsedDiagnostic=traceEventSchema.safeParse(body.diagnostic);
    const d=parsedDiagnostic.success?parsedDiagnostic.data:undefined;
    const diagnostic=d&&d.projectId===params.projectId&&d.taskId===taskId&&d.attemptId===attemptId&&d.provider==='dzen'&&d.traceId===traceId?d:undefined;

    if (response.status === 401 || response.status === 403) {
        throw new RemotePublicationError(`[DZEN_REMOTE_DELIVERY_UNAUTHORIZED] Remote Dzen adapter rejected credentials (HTTP ${response.status}); inspect the registered connection.`,traceId,diagnostic);
    }
    if (response.status === 409) {
        if(options?.verifyExisting&&body.code==='RPD_DZEN_RETAINED_DRAFT'&&body.traceId===traceId&&JSON.stringify(body.binding)===JSON.stringify(packet.binding)){
            const inspection=dzenRetainedDraftSchema.safeParse(body.draftInspection);if(inspection.success)throw new DzenRetainedDraftError(traceId,inspection.data);
        }
        if(options?.verifyExisting&&body.code==='RPD_DZEN_EDITOR_OBJECT_NOT_RECORDED'&&body.traceId===traceId&&JSON.stringify(body.binding)===JSON.stringify(packet.binding)){
            const inspection=dzenEditorInspectionSchema.safeParse(body.editorInspection);
            if(inspection.success&&(!inspection.data.articleHrefPath||inspection.data.articleHrefPath.startsWith(`/profile/editor/id/${config.accountId}/`)))throw new DzenEditorInspectionError(traceId,inspection.data,typeof body.originalTraceSha256==='string'&&/^[a-f0-9]{64}$/.test(body.originalTraceSha256)?body.originalTraceSha256:undefined);
        }
        const parsedCode=deliveryCode.safeParse(body.code);const code=parsedCode.success?parsedCode.data:'RPD_BLOCKED';
        throw new RemotePublicationError(`[DZEN_REMOTE_DELIVERY_BLOCKED] Remote Dzen adapter blocked delivery (${code}); reconcile the original attempt.`,traceId,diagnostic);
    }
    if (body?.state === 'failed_before_submit') {
        const parsedReason=deliveryCode.safeParse(body.reason);const reason=parsedReason.success?parsedReason.data:'RPD_OPERATION_FAILED';
        throw new RemotePublicationError(`[DZEN_REMOTE_DELIVERY_FAILED_BEFORE_SUBMIT:${reason}] Remote Dzen adapter stopped before provider mutation; inspect the original attempt.`,traceId,diagnostic);
    }
    if (!response.ok || body?.state !== (options?.verifyExisting?'VERIFIED':'custody_acknowledged')) {
        const state = typeof body?.state === 'string'&&['disabled','blocked','failed_before_submit','verification_required','receipt_held','custody_acknowledged','VERIFIED'].includes(body.state) ? body.state : `http_${response.status}`;
        const parsedCode=deliveryCode.safeParse(body.code);const code=parsedCode.success?`:${parsedCode.data}`:'';
        throw new RemotePublicationError(`[DZEN_REMOTE_DELIVERY_FAILED] Remote Dzen adapter did not acknowledge verified custody (${state}${code}); reconcile without another send.`,traceId,diagnostic);
    }

    if(options?.verifyExisting&&(body.protocol!=='planner-dzen-publication-verification/1'||JSON.stringify(body.binding)!==JSON.stringify(packet.binding)||body.traceId!==traceId))throw Error('[DZEN_REMOTE_DELIVERY_RECEIPT_INVALID] Verification response is not bound to the original attempt; do not resend.');
    let receipt:VerifiedDzenReceipt;
    try{receipt=requireVerifiedDzenReceipt(body.receipt,{attemptId,digest:packageDigest,accountId:config.accountId,title,text,placement,imageSha256:params.imageSha256},options?.nowMs?nowMs:Date.now());}
    catch(error:unknown){const code=error instanceof Error&&error.message.startsWith('[DZEN_REMOTE_VERIFICATION_REQUIRED]')?'DZEN_REMOTE_VERIFICATION_REQUIRED':'DZEN_REMOTE_DELIVERY_RECEIPT_INVALID';throw new RemotePublicationError(`[${code}] Native proof is missing or does not match the retained accepted package; reconcile without another send.`,traceId,diagnostic);}
    const{objectId,publicUrl,publishedAt}=receipt;

    return {
        adapter: 'dzen',
        deliveryMethod: 'dzen_remote_adapter',
        publishedLink: publicUrl,
        receipt,traceId,
        metrics: {
            dzen_account_id: config.accountId,
            dzen_object_id: objectId,
            dzen_installation_id: config.installationId,
            dzen_published_at: publishedAt,
        },
    };
}
