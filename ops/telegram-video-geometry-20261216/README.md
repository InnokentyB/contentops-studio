# Telegram uploaded-video geometry

GramJS does not read MP4 metadata and otherwise creates 1×1, zero-duration video attributes. Channel uploads now derive display dimensions and duration from bounded MP4 bytes and pass explicit video attributes in every existing caption branch. Images and personal Story handling retain their existing paths. Unsupported or corrupt MP4 metadata fails before provider send.

## Docker verification

This bounded job reuses the already-reviewed production runtime and generated Prisma client; no schema or dependencies change. The existing development image supplies Git for the repository quality gate. The source checkout needs its ignored node_modules link to `/app/node_modules` inside the container. Host paths in Compose refer to this Tower worktree and existing read-only development types/Git metadata.

- Compile: `docker compose -f ops/telegram-video-geometry-20261216/compose.yaml run --rm check -c 'npx --no-install tsc'`
- Focused tests: `docker compose -f ops/telegram-video-geometry-20261216/compose.yaml run --rm check -c 'node --test dist/tests/telegram_channel_video_geometry.test.js dist/tests/telegram_personal_story_video.test.js dist/tests/telegram_task_publication.test.js'`
- Quality: `docker compose -f ops/telegram-video-geometry-20261216/compose.yaml run --rm quality -c 'npm run quality:gate'`

Validation: initial behavioral RED showed absent video attributes and an invalid MP4 reaching send. Final TypeScript compilation, six metadata/adapter/Story tests, 22 publication authorization/idempotency tests and quality gate PASS. A real accepted 1080×1920 master returned matching dimensions and 61.8667 seconds. A standard build initially attempted Prisma regeneration in read-only dependencies; the unchanged existing generated client was reused for compilation. No production credentials, live provider sends, or active schedulers were used in tests.

Production delivery uses two existing service images with only the compiled client and new metadata module overlaid. Both original client modules were byte-identical to the source baseline; unrelated runtime changes, secrets and worker flags are preserved. Keep the prior Cloud Run revisions for rollback. Existing-post repair is an independently scoped operator action with durable intent and native readback, not a new account-specific production route. Owner visual acceptance remains separate from automated geometry verification.
