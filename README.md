# ContentOps Studio

Dzen External Radar coverage and search-screening semantics: [read-only operator contract](docs/dzen-radar-readonly-contract.md).

VK local browser search, Clip editor modules and post verification: [operator readiness and offline runner](docs/operations/vk-browser-adapter-readiness.md). Real-provider enablement remains gated; offline tests do not establish live delivery.

Standalone VK infrastructure dispatch: [consumer bootstrap](docs/operations/vk-connector-consumer-bootstrap.md).
Planner now has a gated pilot1048 queue/receipt/health contract. The consumer is
infrastructure-only and cannot open VK, publish or prove public absence.

ContentOps Studio is a governed content operations workspace for teams that need to turn research into an approved cross-channel plan, coordinate human and AI contributors, publish safely, and learn from outcomes.

[Open the product demo](https://publishplanner-production.up.railway.app) | [5-minute walkthrough](docs/PRODUCT_DEMO.md) | [Connect an MCP agent](docs/MCP_SETUP.md) | [Architecture](docs/ARCHITECTURE.md)

> The hosted demo uses synthetic content and a server-enforced read-only account. Credentials are shared separately and are never stored in this repository.

![ContentOps Studio project overview](docs/assets/contentops-studio-overview.png)

## The problem

Content teams often split research, briefs, drafts, approvals, publishing credentials, and analytics across unrelated tools. The result is difficult to audit: nobody can reliably answer which source informed a claim, which revision was approved, why a task was blocked, or whether a publication changed the next decision.

ContentOps Studio makes that operating chain explicit.

![ContentOps Studio publication workflow](docs/assets/contentops-studio-publication-workflow.png)

## Product workflow

1. **Research intake** collects signals from Reddit and other sources through a separate parser service.
2. **Operational planning** converts initiatives and constraints into dated weekly packages and channel slots.
3. **Role-scoped production** assigns planning, writing, review, art direction, and publishing work to humans or MCP agents.
4. **Governed approval** binds decisions to exact content and visual revisions.
5. **Safe delivery** uses channel-specific connectors or a controlled browser handoff without exposing credentials to agents.
6. **Outcome analytics** stores publication facts and metric checkpoints for the next planning cycle.

## What is implemented

- Multi-project workspaces with owner, editor, and viewer roles
- Weekly editorial packages, operational calendar, dependencies, and status queues
- Cross-channel publication tasks for Telegram, VK (including personal photo Stories with revision-bound native polls), LinkedIn, Habr, Zen, Threads, and manual destinations
- Exact content-revision acceptance and visual QA gates
- Durable media assets through an S3-compatible storage backend
- Publication facts, checkpoints, and cross-channel analytics
- Project-scoped MCP endpoints for planning, writing, art direction, and owner operations
- Human-readable connector setup inside channel settings
- English and Russian interfaces
- Railway deployment with PostgreSQL, Redis, an application service, MCP gateway, and parser workers

## Architecture

```mermaid
flowchart LR
    H[Human operators] --> UI[React workspace]
    A[Claude / Codex / agents] --> MCP[Scoped MCP gateway]
    UI --> API[Fastify application API]
    MCP --> API
    API --> DB[(PostgreSQL)]
    API --> Q[(Redis / BullMQ)]
    API --> MEDIA[(S3-compatible media)]
    PARSER[Research parser services] --> API
    API --> TG[Telegram]
    API --> VK[VK]
    API --> WEB[Browser publishing handoff]
```

The application and MCP gateway share the same project-scoped domain model. PostgreSQL remains the system of record; agents receive capabilities, not database access. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for boundaries and deployment details.

Read-only VK public discovery is available to Planner and Strategist MCP roles. Channel settings accept a separate encrypted `search_access_token` for a classic user/service API key, with existing user-token compatibility. See the [VK search operator contract](docs/vk-public-search-operator-contract.md) for setup, route queries and evidence limits. Credential selection is isolated in `src/services/vk_search/credentials.ts`; the settings field is `frontend/src/components/VkSearchTokenField.tsx`.

## Safety model

- Every project operation is checked against membership and role.
- Remote MCP credentials are bound to a fixed user, project, and capability profile.
- Provider keys, browser sessions, and channel tokens are redacted from API responses.
- Accepted text and approved visual binaries are revision-bound before delivery.
- Shared demo credentials are marked in the database and blocked from every state-changing API request.
- Publication is not considered successful without a provider identity or an explicit manual publication fact.

## Local development

### Requirements

- Node.js 22+
- PostgreSQL 15+
- Redis 7+

### Start the application

```bash
cp .env.example .env
npm ci
npm run migrate:deploy
npm run dev
```

In another terminal:

```bash
npm ci --prefix frontend
npm run dev --prefix frontend
```

The web app runs through Vite in development. Production builds serve the frontend from Fastify.

### Run the MCP gateway

```bash
npm run mcp:remote:dev
```

Configure a project-bound MCP token in the ContentOps Studio settings UI before connecting an external agent. See the [MCP setup guide](docs/MCP_SETUP.md). Do not put production credentials in local configuration files or Git.

### Seed a read-only product demo

The seed is idempotent for the dedicated demo slug and refuses to convert an existing regular account.

```bash
DEMO_USER_EMAIL="demo@example.com" \
DEMO_USER_PASSWORD="use-a-generated-password" \
DEMO_SEED_CONFIRM="CONTENTOPS_STUDIO_PRODUCT_DEMO" \
npm run demo:seed
```

## Verification

```bash
npm run build
npm test
npm run test:ui-contract --prefix frontend
```

## Repository guide

- [`frontend/`](frontend/) - React workspace
- [`src/routes/`](src/routes/) - application and integration APIs
- [`src/services/`](src/services/) - domain workflows and connectors
- [`src/mcp/`](src/mcp/) - scoped MCP server and capability profiles
- [`prisma/`](prisma/) - PostgreSQL schema and migrations
- [`scripts/`](scripts/) - explicit operator and verification tools
- [`docs/`](docs/) - public product and architecture documentation

## Development diagnostics

The Threads pilot establishes [actionable publication diagnostics](docs/operations/actionable-publication-diagnostics.md): safe structured reason codes, operator correction steps and reconciliation guidance. The shared `PublicationDiagnosticError` is serialized at the Threads MCP boundary; other services migrate in reviewed slices under the agent contract.

The [adapter rollout](docs/operations/actionable-adapter-diagnostics-rollout.md) extends this boundary to direct/task publication, browser controls, X native and VK connector tools, HTTP/UI feedback and safe publisher logs. Its coverage table distinguishes shared paths from remaining historical handlers.

## Related service

Research collection and scheduled source processing live in the separate [reddit-parser](https://github.com/InnokentyB/reddit-parser) service. ContentOps Studio consumes its project-scoped API rather than embedding scraper runtimes in the web application.

## Status

ContentOps Studio is an actively developed portfolio product running in production. The hosted demo is intended for product and engineering review, not for storing confidential or regulated information.

## License

ISC License. See [LICENSE](LICENSE).

### Dzen inbound evidence

Planner/strategist can use `ba_dzen_read_inbound` for scoped Studio comments/replies and Activity, then `ba_dzen_read_thread` for an exact public thread. All provider writes and notification read-state changes are blocked. Returned counts are bounded; preserve pagination and coverage gaps. See [reader contract](docs/dzen-inbound-readonly-contract.md).

### Dzen article and reply discovery

External Radar can use `ba_dzen_search_relevant_posts` → `ba_dzen_read_post` → `ba_dzen_read_thread` to review a candidate without direct Dzen access. `ba_dzen_find_replies` combines owned publication inbound with known external threads and channel-bound Planner facts. Counts and history remain bounded; unsupported article layouts and unloaded reply rows retain explicit gaps. See [operator contract](docs/dzen-article-and-replies-contract.md).

Remote MCP idle-session resource ownership, protected requests/SSE,404 reinitialization and isolated verification are documented in [MCP idle sessions](docs/operations/mcp-idle-sessions.md).

Registered VK owner-confirmed absence recovery and local-preview limits are
specified in [the recovery contract](docs/tdpd/vk-absence-recovery/LOCK.md).
`vk_absence_recovery.ts` completes the shared reconciliation lifecycle without
sending, deleting delivery history or substituting a status for a publication fact.

VK verification resolves the original task send claim and exact owner release;
see [binding compatibility](docs/tdpd/vk-verification-binding/RESULT.md).

Bounded native Clip readiness and safe verification diagnostics use the existing
registered-adapter route; see [observation contract](docs/tdpd/vk-native-observation/LOCK.md).
