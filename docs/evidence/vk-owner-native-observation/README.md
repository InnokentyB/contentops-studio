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
