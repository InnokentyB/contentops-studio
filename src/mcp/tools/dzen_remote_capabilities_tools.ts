import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RemotePrincipal } from '../remote-auth';
import {
    getDzenRemoteCapabilities,
    DzenCapabilityFailure,
    type DzenCapabilityFailureReason,
} from '../../services/dzen_remote_capabilities';
import { asToolResult } from './common';

const repairActions: Record<DzenCapabilityFailureReason, string> = {
    HTTP_STATUS: 'Check the registered service route for 404, its configured bearer for 401/403, or service health for 5xx.',
    ENDPOINT_UNSUPPORTED: 'Repair the registered delivery endpoint configuration; a /deliver route is required.',
    INVALID_JSON: 'Repair the registered capability endpoint to return the supported JSON protocol.',
    INVALID_REPORT: 'Align the registered executor capability response with the supported protocol.',
    SCOPE_MISMATCH: 'Repair the registered service project/account/installation binding without changing the requested tenant.',
    TIMEOUT: 'Check the registered service availability and its bounded metadata response time.',
    NETWORK_ERROR: 'Check the registered service connectivity, TLS and redirect configuration.',
    RESPONSE_TOO_LARGE: 'Repair the capability endpoint to return a report within 16 KiB.',
    EMPTY_RESPONSE: 'Repair the capability endpoint to return the supported report.',
};

/** Registered-adapter code metadata only, never provider session or native readiness. */
export function registerDzenRemoteCapabilitiesTools(
    server: McpServer,
    principal?: Readonly<RemotePrincipal> | null
): void {
    server.registerTool(
        'ba_get_dzen_remote_capabilities',
        {
            description: 'Read authenticated self-reported code capabilities/build digest from the existing registered remote Dzen service. No browser/session access, upload or send. Does not verify Dzen login, rights, native readiness or grant publication authorization.',
            annotations: { readOnlyHint: true, openWorldHint: true },
            inputSchema: z.object({
                projectId: z.number().int().positive(),
                channelId: z.number().int().positive(),
            }).strict(),
        },
        async (args) => {
            try {
                return asToolResult(await getDzenRemoteCapabilities(args.projectId, args.channelId, principal));
            } catch (error) {
                return {
                    ...asToolResult({
                        diagnostic: error instanceof DzenCapabilityFailure
                            ? {
                                reason: error.reason,
                                ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
                            }
                            : { reason: 'CONFIGURATION_OR_AUTHORIZATION' },
                        code: 'DZEN_REMOTE_CAPABILITIES_UNVERIFIED',
                        nativeReadiness: 'NOT_CHECKED',
                        publicationReady: false,
                        action: (error instanceof DzenCapabilityFailure
                            ? repairActions[error.reason]
                            : 'Check current owner authorization and the registered tenant/channel configuration.')
                            + ' Do not send as a diagnostic or use an alternate route.',
                    }),
                    isError: true,
                };
            }
        }
    );
}
