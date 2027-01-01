# Dzen: protected continuation after a proven pre-Submit failure

Status: Owner-approved LOCK/QAR/ARCH/RISK; implementation under verification. Engineering gates must pass before live continuation.

## LOCK / operator boundary

Owner may explicitly authorize one continuation of the original accepted package through Planner and the same registered adapter. Admission requires an immutable complete original trace proving final Submit intent was never reached, no submitted-object observation or receipt, no active lease/browser job, unchanged tenant/account/revision/manifest/assets and original approval. Missing, truncated or contradictory evidence remains blocked. Never reset/rewrite attempt65, invoke deliver again, change its idempotency key, clone a task or infer a fact from status.

The original pre-Submit Create may have left an unidentified blank draft. The Owner must accept this specific unresolved draft effect. Do not select or adopt any old draft by recency/title. A separately journalled continuation record links the original attempt and exact approved package. It may create one new article object and durably retain that newly observed object identity before any filling. The old uncertain record stays immutable; continuation is distinct audit history, not a second ordinary Publish.

## QAR / acceptance

- One consumed continuation permit per original attempt/package, bound to Owner authorization; concurrent calls and retries cannot create a second object or Submit.
- Validate original no-Submit trace, existing installation/session, unchanged approved package/assets and no active send before native mutation.
- Durably retain new object/account/editor identity before filling; durably consume final Submit intent before one native final Publish request.
- The new current Create route accepts only exact configured publisherId. HTTP401/403/429 and other failures remain explicit; any new uncertainty stops further writes.
- Success requires native public proof of the new original object plus exact accepted content/media/account, then atomic real PublicationFact and retained attempt/audit links. A URL or receipt alone does not establish success.
- Synthetic failing scenarios first: prior Submit intent; missing/truncated trace; changed package; wrong tenant/role/account; stale/duplicate permit; concurrent requests; crash after Create/Submit; foreign or similar draft; proof mismatch. Run Docker quality/focused/build/CI before rollout. Owner UAT stays explicit.

## ARCH

Use existing Planner Owner authorization and accepted-package/claim locking. Add a shared typed recovery authorization/continuation journal transition, not business-ID production branches. Expose continuation as a documented explicit reconciliation mode; the default reconcile stays read-only. Adapter accepts only the new checked transition, never ordinary deliver reentry. A durable permit is consumed before native mutation, with the original attempt identity and trace digest retained. A continuation with any ambiguous external effect becomes read-only reconciliation; no retry of Create/Submit.

## RISK / rollout boundary

The only acknowledged unresolved earlier effect is a possible blank draft. Do not delete it, adopt it, claim it absent or use it as publication evidence. Earlier final Submit intent is an absolute blocker, even with Owner absence confirmation. No new access/profile/session/API fallback. Do not clear historic task1045 denial or touch VK. Reader compatibility must be proven before rollout; rollback freezes Dzen while preserving later journal data and leaves VK operational. No new live continuation is authorized until this LOCK/QAR/ARCH/RISK boundary is approved and its engineering gates pass.

Existing shared recovery was inspected: browser_recovery_resume.ts admits only pending/PREPARE/NOT_DISPATCHED and explicitly returns submission_permitted=false. Original Dzen mutation_intent/uncertain does not satisfy this contract. Do not relabel the old attempt to fit it. Reuse its Owner/approval locking, execution generation, durable permit and quiescence patterns where applicable; extend the admitted registered-provider transition rather than create a separate task-specific publisher.

Owner approved this boundary explicitly in the task conversation: «Да, согласовываю восстановление №1006 с возможным оставшимся пустым черновиком. Реализуй, выкатывай и доведи одну публикацию до подтверждённой ссылки и факта в Planner». The business IDs are immutable approval context, not executable authority.

Implementation: an additive dzen_continuations table in the already locked FULL-durability provider journal retains its own authorization, original record/trace digests, draft/Submit observations, closed trace and receipt. The original attempts row and trace table are never reset, relabelled or overwritten. A canonical Owner workflow event, scoped to the unchanged accepted package and original attempt, authorizes this transition. The existing actual PublicationFact finalizer completes canonical status only after real native proof; the historic failure remains in its audit and provider journal.

The initial permission is consumed inside the existing browser mutex before native creation. A consumed entry is never re-entered, even after a crash. Only original completed early-editor timeout/write-fence failures with no retained draft or final Submit qualify; authentication/rights denials, challenges, incomplete traces and later content-fill phases remain blocked. Default reconciliation can read a retained continuation Submit object without creating or sending again. No new access, profile, task, key or external transport is used.

Rollback freezes Dzen at Planner, preserves both original and continuation records, and leaves the existing VK-only installation operational. Older readers ignore the additive table but must not be used to execute Dzen while a continuation exists. No database restoration or field deletion is a rollback strategy.
