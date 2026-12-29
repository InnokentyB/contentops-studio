# Publication corrections for reviews 236 and 237

## Operator contract

LOCK — Keep manual delivery manual at dispatch. Bind handoff and approval to the same placement. Keep reads of external feeds and optional permalink probes on validated public destinations. Give editors safe recovery instructions. Never substitute Telegram frames or release a held LinkedIn task.

QAR — Zero automated submissions for manual transport, zero writes on blocked releases, one DNS resolution per probe, no redirects, 8 s deadline, bounded responses and no exception text in discovery errors. Reuse existing approval hashes and preserve successful delivery paths.

ARCH — Enforce policy at dispatch and inside the release transaction. Share the placement rule and HTTPS transport. Keep channel authorization and projection in the existing route. No new schema, providers or background tasks.

RISK — Reject conflicting bindings, mixed public/private DNS answers and stale approvals. A read or failed guard never authorizes a send. Tests use synthetic data, no network, no production secrets. Owner UAT remains separate.

## TRUN on Tower

Base `83168693f8ca2710721d50841867f03e5127386f`. Tests were run in disposable Linux Docker containers with networking disabled. No live platform, customer credentials or production database were involved.

| Review | Regression on the base | Corrected result |
| --- | --- | --- |
| #236 transport | One mocked DEV.to request in manual mode | Blocked before submission, zero calls. Explicit API mode still sends once to the mock. |
| #236 hash | Different hashes with null placement | Both use feed. Explicit article cover is preserved. |
| #236 destination | Unbound fetch after DNS validation | One lookup per read. HTTPS receives the validated IP, original Host and TLS name. Mixed private answers stop before connection. |
| #236 discovery errors | Fastify response lacked a code | HTTP 400 preserves the error field and supplies code, remediation and retry guidance. Synthetic DNS exception text stays private. Access denial remains 403. |
| #237 Telegram | A selected single image could be replaced by an unrelated sequence | Conflicting selection stops before claim. Valid selection picks its own ordered frames. |
| #237 LinkedIn | Held task could create a browser work item | Hold or malformed report blocks release. No task, event or work item writes. Cleared hold permits normal release. |

The initial RSS and Telegram reproductions needed corrected Prisma doubles and owner-release fixtures. Both then failed on the intended assertions. The first implementation passed 146 focused tests, but compilation caught a missing alt-text field in the new test fixture. With that corrected and additional cases included, TypeScript compilation, all 151 focused tests and `npm run quality:gate` passed. The runtime policy baseline remained unchanged.

The first broad Node-only run had 11 fixture failures from unavailable Chrome and a missing standalone connector bundle. Some browser fixtures left loopback listeners open on launch failure. The default container profile could not start sandboxed Chromium. The existing Planner seccomp profile with SYS_CHROOT allowed sandboxed launch. A concurrent browser rerun hit the process limit once. The integrated run uses the reviewed profile, a bounded 512 PID limit, Chromium in the local Playwright image, and `npm run build:vk:connector` with the pinned esbuild 0.27.2. An ephemeral launcher drops the legacy Dzen fixture's no-sandbox argument. All browser pages are local synthetic fixtures.

One connector build stopped when esbuild could not resolve its own package outside a node_modules path. Mounting the same dependencies at the normal path fixed the test environment.

Final result on Tower in Docker, Node 24.13.0 and Playwright image v1.58.2-noble, with networking disabled. Prisma generation, the standalone connector build and TypeScript compilation passed. The combined run passed 1,132 tests with zero failures, cancellations or skips. This count includes the focused tests.

```sh
node --no-experimental-strip-types --test --test-concurrency=2 --test-force-exit --test-timeout=60000 dist/tests/*.test.js tests/tdpd/unified-publication-model.test.cjs
```

The test runner exits after completing the suites. This run does not establish process teardown behavior, live provider compatibility or owner acceptance.
