# Verified Dzen delivery

Use existing Publisher MCP commands: prepare the accepted task, approve its exact packageHash, publish once. A successful response contains the real canonical factId, public permalink and receipt_verified=true. Read ba_get_publication_fact to independently read the stored fact and its verification audit. This flag is reconstructed from matching immutable evidence and canonical fact identity, never from a task status.

For an uncertain result, call ba_reconcile_publication with the same projectId/taskId only. It reads the original retained provider object through the same registered Dzen adapter/session. It has no Submit path, changes no historical attempt into a new business operation, and does not accept a manual URL as evidence. Current accepted revision/media and the original approval remain fenced. A later identical approval cannot replace the original send claim. Unreadable/partial/different evidence creates no fact and never authorizes resend.

The Dzen sender uses the deliver_verified operation. An older protocol peer rejects this verb before any native action; the new Dzen adapter rejects a legacy send before mutation. The verified response binds the original attempt/package/account/object, normalized accepted title/body, the SHA-256-checked upload and the same native image identity. Native observation uses a bounded read-only page in the existing adapter session; it does not use a central cookie reader, alternate API or Codex browser. VK keeps the deliver operation and existing behavior.

## Reproducible provider test dependency

The provider has an existing independent Git repository with a local source bundle rather than a public remote. provider-baseline.tar.gz is a frozen, code-only CI dependency: selected generic runtime sources and synthetic tests from source7edfdefeec3722784a858855c03c6dd6560cabbf plus the already deployed three wall-reader patches documented in docs/operations/vk-wall-readback-20261228. It reproduces the current provider source baseline for image0ed0b94df3baa1e7201c8651a0568eec5d3ce23b2f4db69bdea5848c273d25b1. It contains no .env, profile, journal, Git history or production data. It is not imported as application authority. The Dzen change is the separately reviewable provider.patch; both inputs have SHA-256 checks in provider-inputs.sha256.

Run only in Docker:

```
docker compose -f ops/quality/compose.yaml --profile build build build-check
docker compose -f ops/dzen-verified-tests/compose.yaml run --rm provider
docker compose -f ops/dzen-verified-tests/compose.yaml run --rm focused
docker compose -f ops/dzen-verified-tests/compose.yaml up -d synthetic-db
docker compose -f ops/dzen-verified-tests/compose.yaml run --rm postgres /opt/planner/node_modules/.bin/prisma db push --schema /workspace/prisma/schema.prisma
docker compose -f ops/dzen-verified-tests/compose.yaml run --rm postgres
docker compose -f ops/dzen-verified-tests/compose.yaml down
```

The database is tmpfs-only and isolated from production. Never use down -v. Provider tests compile the frozen old peer and the patched peer, exercise original-object reconciliation and rejection/cleanup/quarantine, and run existing VK/storage/runtime regressions. Real Chromium DOM verification uses a synthetic offline fixture only. Quality checks also run in the independent provider worktree; the archive is not a blanket code-quality exemption.

Production overlays must pin current base image digests, replace only reviewed compiled modules and preserve configuration, both profiles/journals, queues, histories and the shared browser mutex. Recheck live base revisions/images before rollout. Keep previous images and Cloud Run revision traffic for rollback; never restore a stale journal/database snapshot. Normal CI/release checks precede the single authorized live test. Native failure is not success; owner UAT remains separate.

## Exact rollback boundary after the first new Dzen write

New code reads old Dzen custody records, but the old codec cannot read the added native image identity/proof. Do not restart the old image with the Dzen slot enabled after such a write. Before any new write, ordinary whole-image rollback is possible. After a new write, freeze Dzen at Planner, use the saved current configuration with only the VK provider slot enabled, and start the pinned previous provider image with both existing data mounts preserved. The Dzen directory remains unopened/unchanged until compatible code is restored. Never downgrade a journal, remove proof fields or restore an old snapshot to make an old reader start. The synthetic DZEN-RB01 test exercises precisely this boundary and proves old VK starts while the new Dzen evidence stays byte-identical and readable by compatible code.

Native public targets use Dzen's existing 12-byte editor-ID/base64url mapping (already used by the comments reader); the proof returns the actually observed canonical link only after the native page matches the retained original object. Content identity normalizes Unicode composition and whitespace, preserving numbers, operators and code identifiers. A vanity author may use the retained actual native editor URL as account evidence; a foreign author never matches. Loaded native image identity is checked without repeated navigation. Draft/preview banners and partial bodies do not verify. The verified native format in this slice is article_image; a short-post format without an implemented native reader fails before browser/mutation rather than publishing an unverifiable object.
