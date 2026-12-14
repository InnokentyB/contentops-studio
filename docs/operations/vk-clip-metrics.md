# VK Clip metrics

`ba_collect_vk_clip_metrics` accepts `projectId`, `contentItemId`, and a stable `requestId`. Only authenticated owner and growth_analyst profiles can call it. Resolve the current workspace manifest before use.

The command resolves an exact published Clip from its tenant-owned canonical publication fact and active channel. It invokes only the configured independent VK adapter's `/clip-metrics` route. There is no direct API, browser or session fallback. It never uploads, submits, edits or reschedules content.

The adapter shares the existing browser mutex with publication and refuses busy/quarantined profiles. It has a 90-second deadline, strict scoped input, and closed error responses. Counters require an object-local native label; rounded native counts retain their precision. Unavailable fields are unknown/null. This initial reader does not claim that public Clip pages expose average watch time or completion rate.

Each request stores a lifetime capture in the existing metric snapshot table. Same-request retries return the existing capture. New requests create new captures and do not replace exact-window checkpoints. Compare capture times and publication ages; late lifetime captures are not T+24h measurements. Existing rollups include count metrics only and do not sum retention percentages.

Deployment, engineering checks and live availability are separate evidence. A successful response with all fields unknown is not a successful views/retention measurement. No recurring collector or publisher is introduced.
