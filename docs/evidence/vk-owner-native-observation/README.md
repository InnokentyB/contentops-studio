# Existing VK Clip Owner association, no resend

Direct human approval on 2026-12-06 is recorded in LOCK.md. This shared data-driven
mode is part of `ba_reconcile_publication`: `verifyExisting`, original `traceId`,
canonical `confirmedPermalink`, and explicit `ownerAttestation` with current
accepted revision, package hash, manifest checksum, null expected fact, bounded
Owner reference and idempotency key. Only the authenticated current non-demo
project Owner using Publisher or Owner profile can commit it.

The registered adapter must freshly observe the exact account-owned Clip. Missing
original pre-submit object identity remains unresolved. The canonical fact records
manual `owner_attested_v1` / `external_object_only` provenance, with registered
native confirmation time rather than inferred creation time. No receipt_verified,
resend, new provider attempt, session or publication authority. Original uncertain
history is preserved, protected transactionally by row digests and readback.
Idempotent replay returns the actual existing fact and provenance without another
native read. Object conflicts and concurrent edits/revocations fail closed.

Provider source is independently verified; provider.patch records the complete
change from source3d2e99990f23b37f689109e1e2df7fdea1760821. It adds bounded
direct-object evidence and closed boolean diagnostics, never DOM/body/stream URLs.
The original exact native identity predicate for automatic receipts is unchanged.
Container rollout preserves both existing VK and Dzen mounts and credentials.

Validation in Docker: 96 provider tests; provider TypeScript and quality gate PASS
(no new findings against7096). Real PostgreSQL/MCP acceptance:16 scenarios PASS,
including exact replay, no observed object, wrong authority/package/URL, revocation
and edit races, object collision, atomic rollback, parallel accounting and reciprocal
canonical-writer object fencing. App focused/build/quality and CI are release gates.
No schema migration. No real Submit is used for validation. Production native
observation and actual fact creation are recorded separately after rollout.

Google cutover follow-up: `extractNormalizedVkAccountId` previously decrypted the
whole VK channel configuration just to read public vk_id. This unnecessarily
required the unrelated OAuth/session master key and blocked the independent
registered adapter after migration. The getter now reads only validated account
metadata with the same current-over-legacy precedence, without accessing or
returning secrets. Existing adapter bearer, tenant/channel/installation and exact
account checks remain mandatory. New RED/GREEN cases cover encrypted unrelated
credentials without a master key, unchanged input, foreign tenant/account and
malformed identities. These cases are included in regular CI.

Native SPA follow-up: the real registered read found the exact visible playable
player but no head/canonical/embed metadata, because VK renders Clips dynamically.
The reader now also recognizes the exact native owner/object player inside VK's
ShortVideo/Clip-specific player context. Generic videos, other objects, hidden or
unplayable players, foreign accounts and unavailable objects remain unconfirmed.
No Submit, original-attempt authority, receipt or journal logic changed.
Synthetic DOM RED->GREEN and all98 provider regressions pass; provider build and
quality gate pass with unchanged7096 baseline. No real send used for validation.
