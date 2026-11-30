import {asToolResult} from './common';
const actions:Record<string,string>={
    OWNER_REQUIRED:'Use the authenticated current non-demo project owner through Owner or Publisher MCP.',
    IDEMPOTENCY_CONFLICT:'Keep the existing release key bound to its original package; read the audit before another operation.',
    DELIVERY_ATTEMPT_EXISTS:'Reconcile the existing attempt; do not send again or replace its key.',
    PUBLICATION_ALREADY_QUEUED:'Inspect the existing publication work; do not create a competing sender.',
    VK_REMOTE_RELEASE_ROUTE_MISMATCH:'Verify the current registered installation and canonical VK channel. Do not switch transport.',
    VK_REMOTE_RELEASE_CAS_CONFLICT:'Read the current package; the release transaction changed no partial state.',
    VK_REMOTE_RELEASE_UNAVAILABLE:'Inspect protected Planner diagnostics; no successful release is confirmed. Reuse the original key when reconciling.',
};
/** Fixed operator diagnostics only; Prisma/input exceptions never escape this tool boundary. */
export function vkRemoteReleaseDiagnostic(error:unknown):ReturnType<typeof asToolResult>&{isError:true}{
    const match=error instanceof Error?/^\[([A-Z_]+)\]/.exec(error.message):null;
    const candidate=match?.[1];
    const code=candidate&&(candidate in actions||/^VK_REMOTE_RELEASE_(?:TASK_MISMATCH|ASSET_URL_INVALID|DECISION_MISMATCH|PROOF_MISMATCH|PACKAGE_CHANGED|MODE_MISMATCH)$/.test(candidate))?candidate:'VK_REMOTE_RELEASE_UNAVAILABLE';
    return{...asToolResult({state:'blocked',code,published:false,retry_allowed:false,
        action:actions[code]??'Read the current accepted revision, visual, schedule, manifest and audited release; use a fresh exact package only after owner review.'}),isError:true};
}
