# Existing readonly verification: native readiness and safe diagnostics

Owner requested2026-12-06: investigate why the registered executor cannot read the
provided Clip, repair verification and obtain a real Planner fact, with no resend.
This repairs the existing approved READBACK-RECONCILIATION boundary. It grants no
new fact authority, native identity inference, profile, session or publication.

LOCK: same Planner reconciliation, retained original binding, registered account,
mutex and owned browser. Wait for bounded DOM readiness instead of reading the
listing/player once immediately after domcontentloaded. A failed stage returns
only a reviewed code, never opaque null or raw DOM/exception/provider body.

QAR: keep45s native deadline,8 reads per readiness stage,<=512 listing links,
read-only navigation/DOM/waits only; no clicks, inputs, upload/Submit or new key.
Fail closed for unknown identity, wrong community, challenge/login, deadline,
redirect mismatch, missing visible video or unready playable metadata. An
unconfirmed listing is not absence. No raw secrets in HTTP/MCP/log artifacts.

ARCH: executor emits closed observation failure codes through the existing409
response. Planner consumes bounded failure JSON and projects only allowed codes,
explanation/remediation and retry_allowed=false through the actual MCP boundary.
Success protocol/native proof predicates and canonical writer remain unchanged.
Ship compatible Planner handling before executor rollout; preserve/verify
journal/profile backups and immutable rollback image before executor replacement.

RISK: delayed DOM can be retried only as bounded reads of the existing page;
unknown DOM failures stay unconfirmed. Cleanup/quarantine/mutex remain mandatory.
No object sighting becomes a receipt without retained original upload identity.
A user URL is a hint, not proof of accepted media or of a particular Submit.
Existing Owner accounting still requires its protected profile and supported
identity; never silently upgrade the Publisher profile or fake provenance.

RED: old observer misses a fixture whose listing and metadata arrive after the
first read, and returns null for an unobserved listing. Planner loses a reviewed
native code and reports only VK_NATIVE_VERIFICATION_UNAVAILABLE.
