# Registered VK capability diagnostic repair

Owner request, 2026-12-02: diagnose and repair the existing VK executor capability check through Publisher MCP, without publishing video. This bounded amendment preserves the approved Planner -> registered independent adapter interface. No new transport, native check, release, approval or permission is introduced.

Operator boundary: ba_get_vk_remote_capabilities on the current owner-owned tenant/channel. Report a closed diagnostic reason and optional numeric HTTP status; never retain raw exceptions, URLs, response bodies, credentials or secret-bearing schema validation errors. The service report is self-reported code metadata. Native session/Clip permission remain NOT_CHECKED and publicationReady remains false.

Acceptance: distinguish HTTP401/403/404/503, network error, timeout, invalid JSON, invalid strict report and foreign scope. Preserve the existing redaction/oversize/registered endpoint tests. Bound metadata response to 16KiB and five seconds, disallow redirects and arbitrary caller endpoint/token input. Risks: diagnostics must not weaken scope/auth or become an alternate native probe. Existing guards and fixed no-send/no-fallback guidance remain.

TRUN-RED: Docker acceptance failed on the new HTTP diagnostic assertion; prior two tests passed. TRUN-GREEN: four focused tests passed (including all listed boundary cases and the registered MCP handler response). Docker TypeScript backend compilation passed. Docker quality gate passed with 6823 findings against 6823 baseline and no hard stops. Owner UAT not performed. No live publication, upload or session/native probe performed.

Executor amendment remains ops/vk-clips-provider-amendment. Its local source/test success does not attest or update the deployed executor. Deployment must first identify actual source/image and persistent profile/journal custody, preserve rollback and existing attempt history. The deployed legacy capability command cannot reveal why UNVERIFIED occurred; do not infer 404 or absence of Clip implementation from that alone.
