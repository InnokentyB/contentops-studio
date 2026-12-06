# Readonly native observation delivery

RED reproduced delayed DOM missed by the old observer and opaque null failure;
Planner discarded a reviewed native code. These were behavior failures, not an
environment/import error.

Docker-only results:provider compile PASS;93 provider regression/HTTP/journal/
cleanup/readiness tests PASS with no skips; Planner54 focused proof/release/
recovery/MCP-wire tests PASS with no skips; Planner backend compile PASS.
Both quality gates PASS with no new runtime policy debt:Planner6823/baseline6823,
provider7096/baseline7096. No migration, secrets, access, registration or send.

Provider source base3d2e99990f23b37f689109e1e2df7fdea1760821;
new immutable source1f613db7aa2effe5416de6e0f96faa2bfb1465b3.
Full changed source/tests/contract is in docs/evidence/vk-native-observation/provider.patch.
It is an application patch against the existing independent executor source,
not code imported by Planner. The existing source bundle and verified baseline
remain preserved; no older Planner implementation is promoted into main.

Release order:compatible Planner closed-error handling, then the existing
independent executor image. Keep same scope, session, profile, journal, mounts,
resource limits and browser sandbox. Verify private backup and immutable rollback
image before cutover. No Submit for production verification; existing Clip only.

Native observation and exact original-object identity remain separate. Only
retained original identity can yield an automatic receipt/fact. A closed failure
or incomplete listing never proves absence and never enables a resend.
Owner UAT and production native-read result remain pending.
