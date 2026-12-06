# Original task-route binding compatibility

Boundary: existing approved registered-adapter readonly verification contract.
No native send, new credential/profile, absence reset or weaker fact evidence.
The task-route sender records an immutable claim key and an exact owner release.
The previous verifier always selected the latest unified approval key, so a newer
ordinary task send could not be verified and returned ORIGINAL_BINDING_MISMATCH.

Use the scoped immutable send claim, preceding exact owner release and the
original trace's remote_request in their actual order. Bind current revision,
body, media identity, decision, channel, schedule and registered installation.
Preserve the previous unified-approval path when there is no task-route claim.
Do not fall back to an old approval when a newer claim is malformed or stale.
Recheck the release and claim under the existing canonical writer transaction.
Reproduce the existing legacy sender's wire revision default1; accepted revision
remains separately bound by the exact release, and actual trace hash must match.

RED: actual reconciliation selected old-unified-send instead of new-task-send.
GREEN focused52 scenarios in Docker, no network/native provider. Existing writer,
receipt, stale-package, tenant and object-collision guards preserved. Additional
canonical-writer proof requirement remains unchanged: an unconfirmed native
observation cannot create a fact or grant another send.

Owner reported the latest live clip visible, then deleted it before supplying a
native permalink. Do not reinterpret that as never-published absence, and do not
use this fix to send again. No publication authorization is granted by this patch.
