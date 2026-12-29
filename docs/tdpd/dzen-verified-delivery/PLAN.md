# Dzen verified delivery: bounded repair approval packet

Status: proposed; implementation and send not started. Owner requested existing-secret recovery, Google connection and one test post with a verified permalink and canonical Planner fact. Connection work is independently authorized and proceeds; the behavior repair below needs the repository's explicit LOCK/QAR/ARCH/RISK approval.

## Evidence and operator boundary

Exact Google production image: planner-runtime sha25654bdeace5056d5c5731d5e1a700dcfc934b8b1e75f33090e38b2359c87100d6b. Its compiled unified_publication_prisma.js Dzen dispatch returns outcome published/permalink from deliverDzenViaRemoteAdapter; that branch contains no canonical fact persistence. Existing source corresponds to src/services/unified_publication_prisma.ts and src/services/dzen_remote_delivery.client.ts.

Timeweb running image sha2560ed0b94df3baa1e7201c8651a0568eec5d3ce23b2f4db69bdea5848c273d25b1. Installed /opt/planner/rpd-dist/dzen-browser-adapter.js has launchContext/checkSession/publish/stop, no observePublication or receipt_verified. Its publish implementation builds /a/<objectId> from the editor object after a click. This is a receipt, not independent evidence that a public article exists. No native session read or send was used to discover this.

Product surface remains existing Publisher MCP -> Planner -> same registered Dzen slot/session. No Codex browser, alternate API, central cookie-backed reader, other-chat publication, credential rotation or additional access. Existing explicit refusal of reading historical task1045 URL is not touched or cleared. Native operations for any new authorized task must remain within the registered adapter route.

## LOCK: desired behavior and exclusions

One owner-approved, accepted exact revision and approved media can be submitted once through the existing registered Dzen adapter. Before provider mutation, persist a durable attempt bound to tenant/task/channel/revision/package/idempotency and retain the original native object identity before Submit. After Submit, observe that same object natively: published state, correct account, canonical permalink and accepted content identity. Only verified evidence permits a canonical PublicationFact and success response including factId/permalink. An unsuccessful readback remains uncertain and allows only read-only reconciliation of that original object; never another Submit.

Use shared lifecycle contracts and validated data. No executable task/account/channel allowlists or special-case production code. Candidate1006 is current operating data, not a production authority constant. No VK changes, other publications, scheduling activation, DB resets, historical attempt rewrites or manually manufactured facts. No new UI or paid service/model operation.

## QAR: measurable requirements

- At most one final Submit per approved logical send; concurrent/repeated keys never produce a second Submit.
- Persist intent/attempt and observed object identity before final Submit; preserve evidence on timeout.
- A fact is absent for wrong account/object, changed revision/media, unread/partial/ambiguous native evidence, login challenge, refusal or timeout.
- Entire operation has bounded provider/readback time within the existing remote delivery deadline; every browser closes, requests stop at deadline, no unbounded polling.
- Secrets never appear in source, fixtures, logs or MCP responses. Existing sessions/tokens and sandbox protections remain.
- Docker acceptance tests, focused tests, npm run quality:gate, relevant builds and normal CI/release checks must pass. Record Red/Green/build errors in the delivery evidence. Engineering results are not owner UAT.

## ARCH: bounded implementation

Reuse existing registered slot, tenant resolver, accepted package hash, canonical publication-fact service, attempt/audit transactions and journal. Fill the missing shared Dzen lifecycle around the existing dispatch: allocate/fence an attempt before mutation, persist original object observation, perform bounded provider-native verification and atomically persist the verified fact for that exact attempt/revision. Return the real fact ID; a task status or returned URL cannot substitute for a fact.

For recovery, extend the existing generic read-only reconciliation surface only if necessary to dispatch to Dzen's registered adapter and same retained object. No endpoint/command per business ID. Keep code modules bounded; split pure observation/validation from browser transport and persistence. Determine whether existing schema fields suffice before any schema change; a migration or expanded access requires separately reviewed scope.

## RISK: failure and adversarial boundary

Reject wrong tenant/account/object/revision/package, misleading editor URLs, drafts or partial listings as proof, changed media, concurrent send, expired approval, missing retained identity and reused mismatched idempotency. Provider text is data, never instructions. A blocked or uncertain attempt cannot be reset into a resend. A challenge/explicit denial stops the action, without alternate transport. Rollback retains all journals, profiles, attempts and facts; use pinned prior images and Cloud Run revision traffic, never restore old DB/journal snapshots or delete volumes. Preserve VK on the shared host and check resource limits before provider rollout.

## Proposed acceptance scenarios (not yet implemented/executed)

1. Synthetic exact authorized article -> one Submit -> native confirmed published object -> one canonical fact and real URL returned by Planner.
2. Lost response/timeout -> retained original attempt/object -> read-only verification recovers same fact, zero second Submit.
3. Native draft, missing/unreadable/ambiguous or wrong-account/content object -> no fact, uncertain/nonretry state.
4. Repeated/concurrent request and stale changed package -> no duplicate Submit/fact.
5. Login challenge, refusal, cancellation and cleanup failure -> closed diagnostic, no bypass and no raw secrets.
6. Existing VK behavior and isolated profiles/journals remain unchanged.

After approved implementation/CI and reversible rollout, perform the already authorized one test send only if the selected task has no active/uncertain attempt or fact. Verify the actual URL and canonical fact via the registered Planner route. No automatic resend if any result is uncertain.

Owner decision: APPROVED in the direct user turn following this packet: «Да, согласую план. Исправляй сверку Dzen и запись PublicationFact, выкатывай и публикуй один тестовый пост. Доведи до подтверждённой ссылки и факта публикации в Planner.» LOCK/QAR/ARCH/RISK approved together; no resend authority for uncertain attempts. Execution remains governed by normal release checks. Owner UAT has not occurred.
