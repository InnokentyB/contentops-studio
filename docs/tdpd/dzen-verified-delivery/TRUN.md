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
