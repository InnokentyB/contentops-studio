# Retained publication tracing

Scope: VK delivery through both unified Publisher MCP commands and the retained
legacy canonical publication facade. Single- and multi-provider executor modes
use the same tracing core; detailed native steps currently instrument VK. No
OpenTelemetry collector, new publisher, token, profile or consumer is introduced.

Every validated binding derives a32-hex traceId from its canonical identity hash.
Raw keys, request content and account strings are never logged. Planner records
safe request/response/transport/receipt events in its existing workflow audit and
structured stdout. The independent executor records phase starts/completions,
closed failure code, UTC timestamp, elapsed and phase duration, original work
budget/remaining time, mutation/submit intent, truncation and cleanup/telemetry
failure flags. The additive SQLite delivery_trace_events table retains these
records beside custody through process/container replacement with the same
journal volume. It does not change custody format3 or rewrite old attempts.

Current-owner Publisher/owner reads `ba_get_publication_trace({projectId,taskId,
traceId?})`. Planner resolves the latest owned audit binding and calls only the
registered service's authenticated GET /delivery-trace?taskId=...&traceId=....
Slot/provider scope and role/owner/tenant checks remain mandatory. No supplied URL,
credential, native session, DOM or publication action enters this path. Maximum96
executor records,64KiB response and5s read; redirects prohibited. Retention is
per-attempt bounded; records are not automatically pruned. Existing low-disk holds
remain applicable; archival/removal requires separate reviewed maintenance.

A receipt, submit intent, HTTP200 or RPD_OK does not prove a canonical publication
fact. The trace read reports canonical fact presence/publication confirmation
separately. Transport failure reports only its own closed cause, never a fabricated
native phase. For UNKNOWN, retain the original binding; never treat trace access,
missing telemetry, timeout or failed read as resend authority. No logging patch
can recover a cause discarded by an earlier release.

Cancellation/deadline preserve the failed phase rather than cleanup overwriting
it. Logging-storage failures stop progress before further native actions and do
not skip cleanup; cleanup failures retain quarantine. Replay of a frozen attempt
returns its retained diagnostic instead of inventing a fresh successful trace.
The positive Clip-processing gate requires the actual enabled submit control;
expiration/selector errors are not swallowed into successful readiness.

Deployment: review the independent executor amendment and immutable source/image;
retain a verified backup and rollback image, journal/profile/history and original
attempts. Do not initialize/erase existing custody, activate other provider slots,
resend, clear UNKNOWN or modify credentials as part of this rollout. Deploy the
compatible Planner reader before the executor advertises traceProtocol. The
capability self-report hashes the tracing/journal modules, but is not native UAT.
The new tool/bootstrap changes manifest metadata; do not silently rebind old
unpublished approvals. Old compatible code ignores the additive telemetry table
on application rollback; retain it and the new audit history.

No-send verification after authorized rollout: inspect current Publisher manifest
and code capability traceProtocol, then read an existing owned task trace once.
Old NOT_RECORDED is an honest limit. Synthetic HTTP/MCP integration and fault tests
verify correlation/redaction/scope/durability without publishing a real video.
