# Dzen: early editor failure — proposed bounded follow-up

## Observed production result

Checked code501889b is deployed to Google Planner/MCP and the registered Timeweb adapter after green CI. Exactly one Publisher send invocation was made for accepted task1006r1/asset191. Original attempt65, trace57431d0ccd6302f2e1469f132407d376, started2026-12-29T23:28:44.938Z and stopped after28.617seconds with RPD_UI_TIMEOUT. The complete closed trace has mutationIntent=true, submitIntent=false throughout, no truncation and successful cleanup. No final Submit permission/click was reached. It does not establish whether the earlier native create action created a blank draft.

The code clicked the article creation control and waited20seconds for the original page to reach the account-bound editor URL. No native object ID was retained. A popup, navigation change, native request failure or different UI behavior has not been distinguished; none is claimed as a proven root cause. Registered reconciliation reads only an originally retained submitted object; it rejects this attempt before opening a native page. Planner independently returns PUBLICATION_FACT_NOT_FOUND. There is no confirmed public URL.

## LOCK / operator boundary

The existing approved verification route reads a retained object and cannot create/finish a draft or issue Submit. Extend the shared lifecycle for an original early pre-Submit failure, without resetting or replacing its journal/attempt and without creating any fact from status or inference. First add bounded native diagnostic readback through the same Planner command and registered adapter/session, not an operator browser or separate API.

Any send continuation requires explicit admission of the new recovery contract, original exact accepted package approval, and sufficient proof of what the create action did. Missing or ambiguous evidence remains blocked. Never automatically invoke deliver again, change the idempotency key, clone the business task, rewrite history or assume that a missing ID proves absence. A new approval of this plan would not itself establish absence or create a publication permit.

## QAR

- Zero additional Submit during diagnostics/reconciliation; preserve original attempt65 and immutable claim/trace as operating data.
- Return closed actionable states for original-object-not-recorded and editor-opening failures, rather than a generic loop recommending the same unavailable readback.
- Bound native account inspection, time and result size; preserve the existing profile, account scope, mutex, sandbox, request restrictions and secrets boundary.
- Record native draft/object identity as soon as it is actually observed, before content filling; separately retain final Submit intent. Handle same-tab/popup navigation only where confirmed by native evidence; protect the whole existing adapter context from unbound writes.
- Red acceptance tests before implementation, Docker strict builds/tests, quality gates and CI; compatible reversible rollout. No task-specific production branches and no new access/session.

## ARCH

Keep the existing canonical claim/fact/verification path. Add safe original-attempt diagnostic projection from the existing provider journal/closed traces, exposed only by Planner -> registered adapter. Investigate actual native editor controls via a bounded read-only adapter operation. Implement verified generic editor navigation only after the actual discrepancy is identified. If a separate pre-Submit continuation is needed, specify and review its evidence/permission transition before admitting it; the currently deployed reader has no such write authority.

## RISK / acceptance

An incomplete create outcome can leave a draft even when there was no final Submit. Empty/recent/similar drafts alone are not proof of original identity. Any foreign account, ambiguous object, active send, challenge, denial, missing exact package approval or incomplete trace blocks mutation and fact creation. Do not clear the old task1045 denial or use its URL. Keep VK unchanged. Owner UAT remains separate.

Project AGENTS.md requires human approval of LOCK/QAR/ARCH/RISK before scenarios and says UNKNOWN/started/uncertain permits reconciliation only, never resend. The earlier approved plan grants original-object read-only reconciliation; early editor-effect recovery is an additional lifecycle boundary, not permission to bypass those rules.

Owner approved this bounded follow-up in the task conversation: «Да, согласовываю, погнали». This admits the described read-only diagnostics and engineering repair; it does not prove original object identity or authorize another Submit.

Implemented diagnostic slice: original binding and complete nontruncated no-Submit trace are required. The same registered adapter reads the native creation menu with a context-wide GET-only fence and a45second deadline. It does not send a Create request, adopt a draft or write a fact. When static href/target attributes do not reveal navigation behavior, it freezes the entire context offline, aborts every request, blocks WebSockets and Service Workers, then selects the local control only to observe popup/request-kind events. No browser network request is continued in this probe. The response exposes only validated target/path/count fields. Planner returns DZEN_EDITOR_OBJECT_NOT_RECORDED with this evidence, retaining the attempt and avoiding the unavailable-readback loop. Existing submitted-object verification is unchanged.

Production offline probe did not observe a popup; the popup hypothesis is not established. Expose bounded request-kind/method/static-path-template metadata through the same command. Templates retain only fixed protocol words and placeholders; query parameters, headers, cookies, request bodies and opaque account/object segments never enter the response. This requires a compatible optional client-schema extension; the old schema rejects unknown fields safely. No writer/recovery permission is added.

The fully offline probe can block lazy UI code and observe only a client-error report. The admitted diagnostic now continues only trusted static JS/CSS/font GETs, blocking editor navigation and every API request (including GETs), with sockets and service workers blocked. It records only closed resource types, static path templates, status/error flags and a publisher-ID comparison enum; no headers/cookies/query values/body are returned. This remains a read-only diagnostic, not permission to Create/Submit/adopt a draft.

Native root cause subsequently confirmed through the registered read-only diagnostic: current UI calls POST /editor-api/v2/add-publication with the configured publisherId, whereas the old write fence admitted only the legacy publisher-scoped creation path. The probe aborted the native Create request. The shared repair admits this current protocol only once and only with a matching publisherId, records the observed draft before content filling, and distinguishes native Create HTTP failures. Same-page/new-popup handling follows only this action's successful creation response; older editor tabs are excluded. This does not resolve the historical missing original object or grant a replay of attempt65.
