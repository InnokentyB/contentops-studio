# Publication tracing amendment — 2026-12-03

Owner accepted the preceding diagnosis/remediation and requested complete logging, tracking, tracing and verification. This implements that bounded observability amendment through the existing Planner -> registered independent executor route. It does not publish/retry videos, reset attempts, change authorization or infer old missing failure evidence.

LOCK: one server-derived correlation ID across MCP/Planner/remote execution; closed phase and cause on failures, elapsed time/deadline and intent markers; durable executor events and durable Planner outcome; scoped readonly trace retrieval. Existing receipts and canonical facts retain their meanings.

QAR: no content/media URLs/captions/headers/cookies/tokens/raw exceptions/DOM in telemetry; strict allowlisted schemas. At most96 events/attempt,64KiB trace responses,5s readonly query, no redirects. Existing work/cleanup deadlines stay bounded. Trace query performs no native/session/provider action. Old traces absent => NOT_RECORDED, never fabricated. Original binding/journal/scope/audit/idempotency and UNKNOWN no-resend protections remain.

ARCH: derive traceId from validated immutable binding, emit closed event records in provider code, persist additive telemetry table in the existing scoped journal (format3 unchanged), return safe diagnostic envelope with normal outcome. Planner validates correlation and schema, logs only normalized fields, persists safe outcome through existing workflow audit and exposes a current-owner tenant/task-scoped MCP trace read. Runtime single- and multi-provider modes use identical registration. Trace code grants no execution authority. No separate publisher, queue, browser, profile or token.

RISK: validate before persistence/output; arbitrary exception strings cannot become diagnostic codes. Missing/failed tracing cannot permit mutation or lose original custody. Late adapter callbacks after cancellation cannot record success or call submit. Cleanup failure keeps quarantine. Log overflow is bounded and explicitly reported, not converted to publication success. Extra SQLite table is ignored by prior compatible runtime on rollback; no old custody row is rewritten or deleted. Human UAT/deployment evidence remain separate.

TRUN records actual RED/GREEN/check errors in RESULTS.md. No live publication as a test.

Oversized-module decision: legacy Telegram/VK facade and MCP adapter serializer gain only delegated trace-preserving calls; telemetry schemas, storage/query logic and serialization live in separate modules. No new business logic is embedded in those legacy oversized modules. The generic system audit writer is a protocol identity, never an owner, credential or release authority.

Canonical check: trace read also returns the stored task status and whether a canonical published fact exists. `receipt_verified`, `submitIntent` and a successful HTTP response remain separate from canonical publication confirmation. Full detailed UI stages currently cover the VK adapter; the shared runner/storage contract also protects multi-provider runtime without claiming detailed native Dzen tracing.
