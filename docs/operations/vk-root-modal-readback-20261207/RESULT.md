# VK root-modal readback repair — 2026-12-07

## Result

Task1305 «„Не хватает людей“ — причина уже найдена?» is published in canonical Planner with PublicationFact550, audit5496, https://vk.com/clip-240051152_456239026. Registered native read confirmed the existing object and playable view. Fact provenance is Owner-confirmed/manual (owner_attested_v1); receipt_verified=false and original_transport_confirmed=false. Actual original submit time was02:15:06.942Z; fact time02:44:15.934Z is native confirmation time, not an invented original publication timestamp. No resend or reset.

## Proven cause

Trace63f5cdbcbe719b18d2feb0ff642e458a contained one completed submit click and RPD_VK_CLIP_READBACK_MISSING after44.77sec. Actual registered read-only diagnostics showed5 HTTPS VK links, all same owner, all root path `/`, all `z=clip-…`; original parser only accepted that query under `/clips…`. Thus actual native collection links were discarded. Prior113 synthetic tests lacked this real route and did not prove live readiness.

After fixing root-modal parsing, an independent native read found5 links/targetListed=true. Another read saw transient empty DOM; repeated goto in the post-submit loop could reset asynchronous loading. Final repair waits for a hydrated or explicitly empty baseline before mutation and polls the post-submit collection document without repeated reload. Unknown blank is not treated as an empty baseline. It never repeats upload/Submit. Exact same-owner native object readback still precedes receipt; foreign/away/HTTP/video identities and ambiguity remain rejected.

## Release and checks

Source06083d12501d9a76c6a6e48db75af8d578826bd1, provider patch basefc75f80444d1ea703ef703f02e606655a06b0fa4. Production image sha256:ff870e02bbc01ae559da428c6b1c3462c62399bd4c7c744e593c2c6939210157, existing Timeweb executor only. Google Web/MCP unchanged. Docker-only TypeScript build PASS; RED->GREEN root-modal and hydration scenarios; full120/120 regressions PASS; quality PASS7096/baseline7096. Code-only overlay atop pinned existing runtime; no dependencies, access, domain, credentials, profile or queue changes. Four VK/Dzen journal/profile mounts preserved; both providers health deliveryReady=true; backups verified before each cutover and previous immutable images retained.

Final registered readonly check after deployment: native_inventory count5,targetListed=true;5 same-owner HTTPS VK root-modal Clip links. Subsequent Owner confirmation used a fresh native read before the canonical fact writer. Independent final MCP reads confirmed fact550/statuspublished/exactURL; original Planner transport events and executor events byte-for-byte unchanged; completed submit clicks still1. Tasks1264,1283,1290 untouched. No new live publication in this repair.

Existing-object native reconciliation UAT passed. Full automatic link+fact on a future fresh send remains separate Owner UAT; it was not simulated as a new production send here. Historical lost receipt is not converted into an automatic fact.
