# Container acceptance evidence

Owner approved LOCK/QAR/ARCH/RISK and the single live test. These results are engineering evidence, not owner UAT.

- RED: the exact previous production image accepts bare custody and a foreign attempt-shaped receipt; both negative acceptance tests fail as expected.
- GREEN: strict backend/Prisma, frontend and VK connector builds pass in the reviewed Docker build image.
- GREEN: portable independent provider compilation and 117 provider/storage/tracing/VK/Dzen tests pass, zero skipped. This includes legacy custody compatibility, original-object read-only reconciliation, cleanup quarantine, one native publish request and the Dzen-off rollback boundary.
- GREEN: 14 receipt/lifecycle tests pass, zero skipped.
- GREEN: 11 isolated PostgreSQL acceptance tests pass, zero skipped: one canonical fact, atomic audit/attempt completion, lost-response readback, concurrent sends, changed revision, wrong account, non-Owner, tampered evidence, retained original approval, multiple guards, missing claim and forbidden generic native-provenance forgery.
- GREEN: five existing Dzen client tests and seven existing unified publication model tests pass.
- GREEN: npm run quality:gate passes independently in both worktrees, without new runtime policy debt.

TRUN retains initial failed builds/fixtures and subsequent fixes in the operator workspace; failures were not skipped or relabelled. Native DOM verification and production outcome are recorded separately after execution. No live publication was used to generate these synthetic results.

Do not merge while the retired Railway GitHub source remains attached: a main push could trigger its deployment. A checked branch image may be rolled out to the authorized Google/Timeweb targets after green CI without waking Railway.

## Early-editor diagnostic slice

Owner approved the additional LOCK/QAR/ARCH/RISK boundary in EARLY-EDITOR-RECOVERY.md. Red original-object-missing scenario on the previous compiled adapter returned only RPD_RECOVERY; the new bound native diagnostic is tested without journal changes, Submit or a fact. Updated provider suite:118passed, zero skipped. Updated Planner receipt/lifecycle suite:16passed. Strict backend/frontend/connector build and both independent quality gates pass.

Offline native menu fixture in Chromium156: one popup target inspected, zero network/Create/Submit calls, three forbidden request probes denied. The synthetic loopback Service Worker fixture fails on the previous runtime (one worker request), and passes with the new Dzen adapter (zero worker requests/writes/active workers). Source is ops/dzen-verified-tests/service-worker-fixture.cjs; run only in the reviewed isolated browser-fixture container with no production profile/config/journal and no external network. The existing browser sandbox remains enabled. This is native-engine behavior testing, not source-text matching.

Release code2be5977ab670dc2b6ad6eb97c456f1beb2c6d431 passes all GitHub workflows:52644396274 (quality/shared contracts),52644396433 (reliability),52644396380 (LinkedIn). The original live attempt remains unchanged and is inspected without another Publish. Production diagnostic outcome is recorded separately; this engineering result does not mean that the article is published or owner UAT is complete.

The first production menu-only read confirms the configured account and exactly one article choice, but no href/target attribute. It does not prove a popup. The next diagnostic performs a purely local control probe only after context offline mode, abort-all routing, blocked WebSockets and blocked Service Workers. The synthetic Chromium test observes one popup and one aborted navigation, with zero external Create/Submit requests. The public response retains the existing target/path/count schema, so current Google Planner/MCP code needs no further deployment for this diagnostic. Popup/target is reported only when actually observed.

The native offline probe does not show a popup, so no popup navigation fix is asserted. The client-schema negative test on the current production image rejects the richer probe metadata as expected. The extended client accepts only bounded closed kinds, methods, static protocol path words and redacted identity placeholders. The new redaction test proves that query secrets, opaque path strings and foreign origin paths are absent. Provider regression119/119 and Planner receipt/lifecycle17/17 pass, zero skipped; strict backend/frontend/connector build passes.

A lazy-control fixture demonstrates the limitation of the fully offline probe: it cannot load the button's own static code. New Red/Green native fixture uses an intercepted synthetic JS asset, then attempts a synthetic native Create POST. With the new guard, exactly one static asset is read and the Create request is blocked; external Create requests and Submit clicks are zero. No real profile/network/provider is used. Static resource HTTP statuses/failure booleans and recognized publisher-ID match enums are bounded and redacted. Updated provider120/120 and Planner17/17 tests pass; strict build and both quality gates pass. This does not establish a successful production Create/Submit.

## Confirmed native Create protocol repair

The registered read-only production probe confirms POST /editor-api/v2/add-publication with publisherId matching the configured account. The previous fence admitted only the legacy publisher-scoped creation route. The diagnostic blocked this request; no additional Create or Submit was sent. Popup navigation is not established as the original cause.

RED: current native Create path was rejected by the previous fence. GREEN: 126 provider tests pass, including publisher-bound single Create, early durable draft observation, immutable object identity, same-page/new-popup navigation and explicit HTTP403 classification. Strict backend/frontend/connector build and both quality gates pass. Draft identity is now retained before filling accepted content, independently of final Submit permission. HTTP401/403/429 and other Create failures use closed actionable error codes; no request payload, headers or secret is retained.

After any draftObservation write, older strict journal readers must not open the Dzen journal. Rollback freezes Dzen at Planner and runs the retained VK-only configuration/image while preserving Dzen journal/profile unchanged; do not strip the new field or restore an older snapshot over later history. Before such a write the normal whole-image rollback remains compatible. Existing attempt65 is not rewritten or replayed by this repair. Publication success and owner UAT remain unconfirmed.

## Owner-approved early no-Submit continuation

Owner explicitly approved CONTINUATION.md, including the possible unidentified blank draft. RED on previous compiled provider: continuation module absent; RED on previous compiled Planner: explicit continuation schema rejected. Provider134/134 and Planner18/18 focused tests pass after fixing the strict scope DTO; shared unified model9/9 passes. Strict backend/frontend/connector build passes. Initial quality gate attempts returned RUNTIME_POLICY_REPORT_INVALID under severe Tower load; no timeout/baseline/control was relaxed. Initial synthetic database startup collided with an unrelated occupied subnet; no existing network was modified. A separate local-only network override is used. Subsequent quality, final provider additions and PostgreSQL results are recorded separately. No live continuation has been called at this stage.

Final provider140/140, Planner receipt/lifecycle/recovery schema18/18, unified model9/9 and actual isolated PostgreSQL13/13 pass, zero skipped. Strict backend/frontend/connector build passes. Original rights denial, truncated trace, foreign account, changed payload, substituted object and cleanup failure are rejected. The synthetic DB and its isolated local network were stopped/removed without volume deletion. Runtime-policy component independently reports PASS with unchanged972baseline findings; parent quality execution still exceeded its fixed15second child-report budget under host load, so a full gate PASS is not yet asserted here.

## Retained pre-Submit child draft inspection

One admitted live continuation reached image_upload and stopped with RPD_UI_TIMEOUT after30seconds waiting for the image input. Complete child trace records submitIntent=false and successful cleanup; canonical PublicationFact remains absent. No second continuation/Create/Submit was called. The original journal and trace remain preserved.

The shared default reader now supports the child's durably retained draft identity without adopting a similar draft or granting write recovery. It opens only that editor account/object with context-wide read fencing, blocked WebSockets and existing blocked Service Workers. It returns bounded title/body match booleans, file-input/accept/control counts and labels, never raw body, profile data or credentials. No receipt/fact can be produced from this draft diagnostic. Corrected RED on the preceding compiled route returns RPD_OBSERVATION for a retained eligible child draft; the earlier ineligible-deadline fixture failure is retained separately. GREEN: provider141/141, Planner19/19 and both unchanged quality gates PASS; strict backend/frontend/connector compilation PASS. Native inspection result and build export/CI are recorded separately. Consumed continuation remains non-reentrant.
