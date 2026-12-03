import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RemotePrincipal } from '../remote-auth';
import { getPublicationTrace, publicationTraceInput } from '../../services/publication_trace_read';
import { asToolResult } from './common';
/** Existing owner/publisher context only; retained metadata, never native/provider/session access. */
export function registerPublicationTraceTool(server: McpServer, principal?: Readonly<RemotePrincipal> | null, read: typeof getPublicationTrace = getPublicationTrace): void {
    server.registerTool('ba_get_publication_trace', { description: 'Read the current-owner tenant/task-scoped stored publication trace from Planner and its registered VK executor. Returns phases, closed failure code, timing and intent markers only. Does not open VK, publish, reset, reconcile, grant retry or establish native absence. Old missing telemetry remains NOT_RECORDED.', inputSchema: publicationTraceInput, annotations: { readOnlyHint: true, openWorldHint: true } }, async (args) => {
        try {
            return asToolResult(await read(args, principal));
        }
        catch (error: unknown) {
            const code = error instanceof Error && error.message === '[MEDIA_UPLOAD_OWNER_REQUIRED]' ? 'PUBLICATION_TRACE_OWNER_REQUIRED' : error instanceof Error && error.message === '[PUBLICATION_TRACE_SCOPE_MISMATCH]' ? 'PUBLICATION_TRACE_SCOPE_MISMATCH' : 'PUBLICATION_TRACE_UNAVAILABLE';
            return { ...asToolResult({ code, action: 'Check current owner scope and registered trace support. Do not resend or use an alternate route.', mutatesState: false, publicationAuthorized: false }), isError: true };
        }
    });
}
