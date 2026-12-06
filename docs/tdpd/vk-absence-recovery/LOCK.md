# Shared VK absent-attempt recovery: proposed boundary

Status: prepared for owner approval; not implemented or deployed.

## Observed production result, 2026-12-06

Direct owner confirmed task1264 absent and authorized publication and verification.
Publisher MCP `ba_reconcile_publication({projectId:10,taskId:1264,confirmedAbsent:true})`
returned RECONCILED_ABSENT, remoteResolved=true, previousState=uncertain,
retryAllowed=true. The registered independent adapter archived the old attempt.
Planner still reports publishing/provider_result_uncertain, no canonical fact and
no URL. Local preview blocks with PREVIEW_TASK_NOT_READY,
PREVIEW_RECONCILIATION_REQUIRED, PREVIEW_INDEPENDENT_ADAPTER_NOT_CHECKED.
No new Submit, release, approval, direct database edit or status reset was performed.
Task1283 was not touched.

## LOCK: intended reusable behavior

Complete the existing owner-confirmed-absence lifecycle through the registered
adapter. Only after an explicit successful scoped remote archival, atomically
record the immutable reconciliation event and return the exact unchanged accepted
package to a state requiring a fresh owner release. Never infer absence from a
missing receipt, failed readback, timeout or remoteResolved=false. Never delete or
rewrite prior attempts/traces/facts/releases. No production task-specific code.

A return to readiness is not a send, login proof or canonical publication fact.
Release/send remain separate guarded operations. The existing normal task sender
must record a verified receipt and canonical fact automatically on real success.
No repeat Submit after a newly uncertain result.

## QAR: measurable acceptance requirements

- Successful remote archive plus matching current package and no fact/receipt/live
  claim permits exactly one local transition and one immutable recovery record.
- Competing claim/fact/package edit, remote refusal/timeout/unresolved result,
  foreign tenant, non-owner or unsupported prior state fails closed without
  granting send readiness. Preserve evidence even when remote archival succeeds
  but local transaction fails; replay must recover without another publication.
- Original attempts remain queryable. Historical attempts do not confer fresh
  release authority and do not get removed merely to satisfy assertNoHistory.
- Fresh release binds current accepted revision/body/media/Art decision/channel/
  manifest and original installation; no reused old release or mutable approval.
- Synthetic tests cover actual command boundary and serialized safe errors;
  Docker focused tests, quality:gate, relevant build and CI are required.
- No raw tokens/cookies/provider error payloads in logs or public artifacts.

## ARCH: proposed shared mechanism

Extend existing absence reconciliation with a durable recovery binding for the
resolved original attempt and exact package, rather than a generic task reset.
Use a transaction/CAS to consume that binding for recovery and fresh release.
Adapt the normal task-release history guard to recognize only demonstrably
resolved historical attempts; unrelated/active/uncertain attempts still block.
Support idempotent recovery after the remote-archive/local-commit boundary.
Keep remote registered-adapter control and normal task sender as the only paths.
Do not use the unified dispatcher's missing-fact behavior as an escape hatch.

## RISK: explicit limits

No direct DB/journal mutation, browser/API fallback, new identity/profile/task,
weaker receipt evidence, manual success or silent deletion of delivery history.
Reject ambiguous concurrent state rather than treating retryAllowed as readiness.
Task1264 is operational data only; task1283 already exists in VK and must never
be resent. Production rollout requires usual tests/CI and rollback of code only;
never roll back immutable publication or recovery evidence.

## Remaining independent defect

The existing native Clip readback can abort on a transient DOM read failure.
Successful publication cannot be promised by this state-recovery fix alone.
Before a new Submit verify bounded readback/reconciliation readiness through the
same registered adapter. A missing or ambiguous native result remains uncertain.

## Requested owner decision

Approve this LOCK/QAR/ARCH/RISK boundary for the shared absent-attempt recovery,
implementation and ordinary gated production rollout, then one task1264 Submit
only after all release/readback checks pass. Owner UAT remains separate.

Owner approved implementation and production rollout in this chat on2026-12-06:
«Тогда исправляй восстановление статуса после сверки и эту ложную блокировку
preview. Выкатывай и доводи №1264 до публикации с подтверждённой ссылкой и фактом
в Planner. №1283 повторно не отправляй.»

Preview change: separate NOT_CHECKED information from actual local blockers;
retain submission_permitted=false, retry_allowed=false and all actual guards.
Bounded initial implementation fails closed on other owning lifecycles or local
DeliveryAttempt rows; it does not delete history or generalize an unsafe reset.
Historical successful adapter reconciliation may be completed only when it is
newer than the last delivery trace, bound to the same owner approval/package,
with no intervening release/claim/receipt/new delivery. Otherwise require repair.
