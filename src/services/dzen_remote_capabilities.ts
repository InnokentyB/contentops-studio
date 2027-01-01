import { z } from 'zod';
import type { RemotePrincipal } from '../mcp/remote-auth';
import {
    resolveDzenRemoteDeliveryConfig,
    extractNormalizedDzenAccountId,
    type DzenRemoteDeliveryConfig,
} from './dzen_remote_delivery.client';

const schema = z.object({
    protocol: z.literal('planner-delivery-capabilities/1'),
    provider: z.literal('dzen'),
    projectId: z.number().int().positive(),
    accountId: z.string(),
    installationId: z.string(),
    buildSha256: z.string().regex(/^[a-f0-9]{64}$/),
    evidenceBasis: z.literal('self_reported_code'),
    formats: z.array(z.enum(['article_image', 'post_image'])).max(2),
    maxPackageBytes: z.number().int().positive().max(65536),
    chromiumSandbox: z.boolean(),
    nativeSession: z.literal('NOT_CHECKED'),
    verificationProtocol: z.literal('planner-dzen-publication-verification/1').optional(),
    nativePublicationProof: z.literal('dzen-native-publication/1').optional(),
    deliveryOperation: z.enum(['deliver', 'deliver_verified']).optional(),
    verifiedFormats: z.array(z.enum(['article_image', 'post_image'])).max(2).optional(),
    publicationAuthorized: z.literal(false),
}).strict();

export type DzenCapabilityFailureReason =
    | 'ENDPOINT_UNSUPPORTED'
    | 'HTTP_STATUS'
    | 'EMPTY_RESPONSE'
    | 'RESPONSE_TOO_LARGE'
    | 'INVALID_JSON'
    | 'INVALID_REPORT'
    | 'SCOPE_MISMATCH'
    | 'TIMEOUT'
    | 'NETWORK_ERROR';

/** Closed, secret-free diagnostics: never retain the original error, response body or URL. */
export class DzenCapabilityFailure extends Error {
    constructor(readonly reason: DzenCapabilityFailureReason, readonly httpStatus?: number) {
        super('[DZEN_REMOTE_CAPABILITIES_UNVERIFIED]');
        this.name = 'DzenCapabilityFailure';
    }
}

/** Read code capabilities from the registered service only; no session/login/rights observation is performed. */
export async function fetchDzenRemoteCapabilities(
    config: DzenRemoteDeliveryConfig,
    fetchImpl: typeof fetch = fetch
): Promise<z.infer<typeof schema>> {
    const endpoint = new URL(config.endpoint);
    endpoint.pathname = endpoint.pathname.replace(/\/deliver\/?$/, '/capabilities');
    endpoint.search = '';
    endpoint.hash = '';
    if (endpoint.pathname === new URL(config.endpoint).pathname) {
        throw new DzenCapabilityFailure('ENDPOINT_UNSUPPORTED');
    }
    try {
        const response = await fetchImpl(endpoint, {
            method: 'GET',
            headers: { authorization: `Bearer ${config.bearerToken}` },
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) {
            await response.body?.cancel();
            throw new DzenCapabilityFailure('HTTP_STATUS', response.status);
        }
        if (!response.body) {
            throw new DzenCapabilityFailure('EMPTY_RESPONSE');
        }
        const reader = response.body.getReader();
        const parts: Uint8Array[] = [];
        let size = 0;
        try {
            while (true) {
                const part = await reader.read();
                if (part.done) break;
                size += part.value.byteLength;
                if (size > 16384) throw new DzenCapabilityFailure('RESPONSE_TOO_LARGE');
                parts.push(part.value);
            }
        } finally {
            try {
                await reader.cancel();
            } finally {
                reader.releaseLock();
            }
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(Buffer.concat(parts).toString('utf8'));
        } catch {
            throw new DzenCapabilityFailure('INVALID_JSON');
        }
        const checked = schema.safeParse(parsed);
        if (!checked.success) {
            throw new DzenCapabilityFailure('INVALID_REPORT');
        }
        const result = checked.data;
        if (
            result.projectId !== config.projectId
            || result.accountId !== config.accountId
            || result.installationId !== config.installationId
        ) {
            throw new DzenCapabilityFailure('SCOPE_MISMATCH');
        }
        return result;
    } catch (error) {
        if (error instanceof DzenCapabilityFailure) throw error;
        throw new DzenCapabilityFailure(
            error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
                ? 'TIMEOUT'
                : 'NETWORK_ERROR'
        );
    }
}

/** Authenticated tenant-owned channel resolution, with no caller URL or credential input. */
export async function getDzenRemoteCapabilities(
    projectId: number,
    channelId: number,
    principal: Readonly<RemotePrincipal> | null | undefined
): Promise<Record<string, unknown>> {
    const [{ default: db }, { mediaUploadOwner }] = await Promise.all([
        import('../db'),
        import('./media_upload_repository'),
    ]);
    const config = resolveDzenRemoteDeliveryConfig();
    if (!config || config.projectId !== projectId) {
        throw Error('[DZEN_REMOTE_CAPABILITIES_SCOPE_MISMATCH]');
    }
    await db.$transaction(async (tx) => {
        await mediaUploadOwner(tx, projectId, principal);
        const channel = await tx.socialChannel.findFirst({
            where: {
                id: channelId,
                project_id: projectId,
                type: { in: ['dzen', 'zen', 'zen_article'] },
                is_active: true,
            },
        });
        const channelConfig = z.record(z.string(), z.unknown()).safeParse(channel?.config);
        if (
            !channel
            || !channelConfig.success
            || extractNormalizedDzenAccountId(channelConfig.data) !== config.accountId
        ) {
            throw Error('[DZEN_REMOTE_CAPABILITIES_SCOPE_MISMATCH]');
        }
    });
    const result = await fetchDzenRemoteCapabilities(config);
    return {
        ...result,
        codeCapabilitiesVerified: true,
        articleCodeReady: result.formats.includes('article_image') && result.chromiumSandbox,
        postCodeReady: result.formats.includes('post_image') && result.chromiumSandbox,
        observation: 'registered_service_self_report',
        nativeReadiness: 'NOT_CHECKED',
        publicationReady: false,
    };
}
