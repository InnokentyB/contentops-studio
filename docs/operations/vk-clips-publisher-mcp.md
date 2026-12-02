# Supplied MP4 → VK Clips through Publisher MCP

This amendment reuses PR215 remote Clip delivery and PR216 exact owner-release. It adds resumable source ingestion and Clip-aware owner release, not a new provider/transport. Support: one MP4 up to50MiB, caption1–4000characters, explicit `clip` placement, existing registered community/account. Images retain10MiB ingestion. MOV/WebM, transcoding, feed video, batch and unattended scheduling are outside this amendment.

## Chat workflow and authority

The chat must actually have access to video bytes or to a supported attachment bridge. Connecting an MCP server alone does not grant filesystem access to chat attachments. Do not claim universal attachment support or request a local path that the MCP container cannot read. A client agent with attachment bytes chunks them itself; the owner never encodes base64, moves files between services, copies tokens or supplies storage configuration.

The existing content/review lifecycle must first provide an accepted Clip task and active `SOURCE_REQUIRED` or `MANUAL_ASSET_REQUIRED` Art decision. Publisher reads readiness and uses the five `ba_media_upload_*` tools. It cannot create an Art decision or approve its own asset. Existing Art Director/visual reviewer (through its separately authorized managed role/worker) must perform normal decision/review. Publisher-only MCP access does not magically impersonate that role; if the host cannot orchestrate the existing review role, the workflow reports the missing review rather than silently accepting video. A genuinely unattended single-connection Art orchestration path is not claimed by this patch.

1. `ba_media_upload_begin`: project/task, expected accepted revision/decision, byte length, original filename, SHA256 and stable upload key. Returns upload UUID,1MiB chunk limit and receipt.
2. `ba_media_upload_part`: scoped upload UUID, zero-based part, canonical base64 for at most1MiB and part SHA256. Repeat the same part safely; conflicting bytes are rejected. `status` returns received indexes and phase without source bytes.
3. `complete`: verifies ordered bytes, full hash, signature, current owner and exact current revision/body/Art/reassessment binding; stores content-addressed MP4 and atomically creates one canonical candidate/review work item. Replay returns the existing asset. No automatic visual approval, release or send. `abort` removes private staging and preserves any completed asset.
4. Art review selects/approves the candidate through the existing role. The exact accepted caption and original video remain bound. Publisher uses `ba_get_visual_readiness` to wait for readiness; owner need not operate storage or browsers.
5. `ba_get_vk_remote_capabilities` reads code metadata from the registered service only: format, limits, self-reported build digest and sandbox configuration. `nativeSession/nativeClipPermission=NOT_CHECKED` stays explicit. No upload/provider session control, bearer exposure or native readiness proof.
6. After exact-package owner authorization, `ba_release_approved_vk_remote_task` accepts feed image or Clip MP4 and current authorized Art decision. Its receipt retains protocol1 and binds placement along with revisions/hashes/decision/dates/current manifest/install. An existing image release remains compatible.
7. `ba_publish_publication_task(dryRun:true)` checks stored package/release only. One separately authorized `dryRun:false` with stable send key hands the package to the registered service. Canonical Clip fact/permalink must confirm publication. UNKNOWN/started/errors require original-attempt reconciliation; no automatic retry, key replacement, browser queue or direct API fallback.

## Resource and storage boundary

Staged chunks are private `planner.media_uploads/media_upload_chunks` database rows, never predictable public objects or local ephemeral files. Max2 active sessions per owner/project, max50MiB each; accepted size reserves quota. Processing has a2-minute lease to prevent parallel full-buffer assembly and a60-second R2 upload cancellation. A lost processing lease can be recovered for ingestion only, with identical hashes; this grants no publication retry. Sessions expire logically after24h. `begin` expires and removes abandoned staging for that owner; explicit `abort` can clean staging. Physical deletion is on those bounded operations, not a newly activated scheduler. Completed metadata/asset receipt persists; final assets are preserved.

Bounded completion currently requires the existing R2 provider, where the SDK supports abort signals. It fails closed instead of falling back to Supabase or local disk for this operation. Existing image/Supabase behavior is retained. The executor amendment uses an exact configured `RPD_MEDIA_ALLOWED_HOSTS` public R2 object hostname and forbids redirects. No new credentials, bucket, account, profile or consumer is created.

## Release and limits of evidence

Apply additive migration20261202100000_media_upload_sessions after verified backup/isolated restore. Deploy matching Planner app+MCP and the existing executor amendment; do not activate duplicate consumers. Existing user approval for PR216 does not approve this new release. Preserve the remote journal/profile and require no active/uncertain operations during cutover. Rollback application code only, preserving new tables, upload receipts, assets, facts and journals; never down-migrate/drop accepted uploads as routine rollback.

Publisher bootstrap now advertises the video workflow, changing manifest checksum. Any earlier pinned unpublished release/preflight must remain blocked as stale until its separate legitimate reapproval. Do not rebind task1002 or any existing release automatically.

Local tests prove code behavior, not deployed Clip execution or actual browser sandbox availability on the target kernel. A no-send metadata readback after rollout is separate from exact-video live owner UAT. This amendment uploads/publishes no production video by itself.
