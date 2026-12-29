import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RemotePrincipal } from '../remote-auth';
import {
    approvePublicationInput,
    preparePublicationInput,
    publishPublicationInput,
    reconcilePublicationInput,
} from '../../services/unified_publication_contract';
import {
    approvePublication,
    preparePublication,
    publishPublication,
    reconcilePublication,
    type UnifiedPublicationDeps,
} from '../../services/unified_publication.service';
import { asToolResult, EXTERNAL_PUBLICATION_ANNOTATIONS, INTERNAL_MUTATION_ANNOTATIONS } from './common';
import {vkAbsenceRecoveryError} from '../../services/vk_absence_recovery';
import {nativeVerificationDiagnostic} from '../../services/vk_native_verification_diagnostics';
import {DzenGuardError} from '../../services/dzen_verification_contract';

function safeCode(error: unknown): string {
    const msg = error instanceof Error ? error.message : '';
    const match = /^\[([A-Z0-9_]+)\]/.exec(msg);
    return match ? match[1] : 'UNIFIED_PUBLICATION_ERROR';
}

function wrap(work: () => Promise<object>) {
    return work().then(
        (res) => asToolResult({ ...res }),
        (err: unknown) => ({ ...asToolResult(vkAbsenceRecoveryError(err) ?? nativeVerificationDiagnostic(err) ?? dzenFailure(err) ?? { error: safeCode(err) }), isError: true })
    );
}
function dzenFailure(error:unknown){
    const code=safeCode(error);if(!code.startsWith('DZEN_'))return null;
    return{error:code,message:'A Dzen prerequisite or original-attempt verification check failed.',retryAllowed:false,
        actions:['Inspect the current accepted package with ba_prepare_publication.','For a retained started or uncertain attempt, use ba_reconcile_publication with the same project/task and omit a manual permalink; never resend.'],
        ...(error instanceof DzenGuardError?{guardFailures:error.failures}:{})};
}

/** Unified 4-tool publication permission and execution surface across all channels. */
export function registerUnifiedPublicationTools(
    server: McpServer,
    principal?: Readonly<RemotePrincipal> | null,
    depsResolver?: () => Promise<UnifiedPublicationDeps>
): void {
    const getDeps = async (): Promise<UnifiedPublicationDeps> => {
        if (depsResolver) return depsResolver();
        const { productionUnifiedPublicationDeps } = await import('../../services/unified_publication_prisma');
        return productionUnifiedPublicationDeps();
    };

    server.registerTool('ba_prepare_publication', {
        description: 'Read-only publication preview: returns single packageHash, channel/media preview, adapter readiness and blockers.',
        annotations: { readOnlyHint: true, openWorldHint: false },
        inputSchema: preparePublicationInput,
    }, async (args) => wrap(async () => preparePublication(args, principal, await getDeps())));

    server.registerTool('ba_approve_publication', {
        description: 'Single owner approval bound to exact packageHash. Replaces separate consent + release steps; set publishNow=true to publish immediately.',
        annotations: INTERNAL_MUTATION_ANNOTATIONS,
        inputSchema: approvePublicationInput,
    }, async (args) => wrap(async () => approvePublication(args, principal, await getDeps())));

    server.registerTool('ba_publish_publication', {
        description: 'Publish an owner-approved task using its exact packageHash. Server selects the registered channel adapter and enforces idempotency.',
        annotations: EXTERNAL_PUBLICATION_ANNOTATIONS,
        inputSchema: publishPublicationInput,
    }, async (args) => wrap(async () => publishPublication(args, principal, await getDeps())));

    server.registerTool('ba_reconcile_publication', {
        description: 'Inspect/reconcile without resend. Dzen uses projectId/taskId only: the registered adapter reads the retained original object and records a real canonical fact only from native proof bound to the accepted package; no Submit or manual URL substitution. Owner confirmedAbsent=true completes registered VK absence reconciliation only after protected recovery. For an original uncertain VK Clip use verifyExisting=true and original traceId; optional confirmedPermalink is only an observation hint. A real fact requires exact retained original identity; otherwise retryAllowed=false. Never combine verification with confirmedAbsent.',
        annotations: {...INTERNAL_MUTATION_ANNOTATIONS,openWorldHint:true},
        inputSchema: reconcilePublicationInput,
    }, async (args) => wrap(async () => reconcilePublication(args, principal, await getDeps())));
}
