# Audited release for the registered VK remote adapter

`ba_release_approved_vk_remote_task` records the current owner's authorization for one exact accepted VK feed-image package. It changes `approval_required` to `owner_released`, leaving the task ready for execution. It does not enqueue browser work, contact VK, send to the service, verify a login, or record a publication fact.

Use the authenticated current non-demo project owner through the Owner or Publisher MCP role. Inputs bind project/task/channel, accepted revision, body SHA256, approved selected asset ID and SHA256, current art decision/version, schedule and publish timestamps, manifest checksum, approval reference and a stable release idempotency key. Identity, endpoint, installation and account come from current server-side records/configuration. No credentials belong in tool arguments.

Release requires the active channel and matching registered remote installation, approved same-revision feed image and art decision, ready text/handoff and no prior attempt, fact or unfinished publication work. The transaction takes canonical record locks, performs a compare-and-set and writes immutable audit. Reusing a key with another request is rejected; reusing it for a changed package does not widen authority.

After release, the existing `ba_publish_publication_task` dry-run verifies the VK-specific release rather than a Telegram release. Actual sending remains a separate explicit call with its own stable send key. Before claiming the task the sender rechecks the fresh package, current owner/manifest/installation and attempt/work history under transaction locks. Configuration readiness is not native VK login or publishing-rights proof. Existing route restrictions remain applicable.

A known attempt or uncertain result requires reconciliation of that original attempt. Never replace its key, manufacture a publication fact, switch to a browser queue or use a direct API fallback. Fixed diagnostic codes distinguish owner/release/package/route/history conflicts without exposing raw database errors.

This release surface currently supports approved image feed packages. Other formats retain their existing release paths and are not implicitly authorized. No new scheduler, consumer, environment variable or provider credential is introduced.
