# Recovery / preview delivery evidence

Owner boundary approved2026-12-06 in LOCK.md. No live send during engineering.

- RED: AR01 missing protected recovery and AR02 unconditional retry failed;
  P12 VK/Dzen/Zen valid local metadata incorrectly BLOCKED. Docker, network none.
- Build1/2: failed TypeScript nullable narrowing in the new module. Corrected by
  returning validated channel/asset references, without unchecked narrowing casts.
- Focused GREEN:70/70 tests, no skipped/error, Docker network none. Includes actual
  in-memory MCP serialization, protected original release/sender and Clip routes.
- PostgreSQL GREEN:7/7 tests on separate temporary synthetic Docker database.
  Covers real transaction/locks, racing recovery, idempotent audit and preserved
  trace, package edit refusal, plus existing owner release PostgreSQL scenarios.
- Quality:PASS, no new runtime policy findings (6823/baseline6823).
- No schema migration, credentials, permissions or provider transport changes.
- Shared recovery intentionally refuses local DeliveryAttempt/connector/active
  provider work ownership rather than deleting or mutating those histories.
- If remote archive succeeds but no durable local proof can be committed, preserve
  the hold and repair the original reconciliation; never infer readiness from a
  missing remote row. No automatic retry of an uncertain external mutation.
- LOCAL_VALID remains only metadata: provider/credential/release readiness stays
  NOT_CHECKED, provider_called=false, submission_permitted=false, retry_allowed=false.
- Production rollback is code only. Never undo recovery/attempt/fact audit records.
- Engineering checks are not owner UAT; live publication verification remains open.

Commands use tests/tdpd/vk-remote-release.compose.yaml for the synthetic PostgreSQL
fixture; npm run quality:gate and backend tsc run in reviewed Docker check images.
