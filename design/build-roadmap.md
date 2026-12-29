# Nizam al-Mulk: build roadmap

This turns the six phases in the [README](../README.md#9-implementation-roadmap-16-week-mvp-after-al-idrisi-ibn-majid-and-ibn-al-haytham) into numbered plans. Each plan is one pull request that leaves `main` working. The order puts a usable vertical slice first (a shared live map), then grows it outward: identity and access, a richer air/sea picture, fusion, planning, resilience, and finally production hardening.

Status key: ✅ done · 🚧 in progress · ⬜ not started

## Guiding decisions

**Build standalone first.** The README assumes al-Idrisi (ingestion), Ibn Majid (edge) and Ibn al-Haytham (telemetry) are already running. They aren't yet: idrisi-platform is only being scaffolded. So Nizam reads public feeds directly, behind one small interface (`TrackSource` in `packages/feeds`). When al-Idrisi publishes tracks, an `IdrisiSource` replaces the direct adapters (Plan 07) without touching the poller, the API or the UI.

**Shared code lives in bayt-al-hikma.** The five platforms (al-Idrisi, Ibn Majid, Nizam, Ibn al-Haytham, Ibn Sina) share general-purpose code through [bayt-al-hikma](https://github.com/forhad-h/bayt-al-hikma), pinned to a release tarball. Nizam takes the OpenSky client, bounding boxes, map formatting (altitude ramp, units), the classification codes, the OIDC token check (`bayt-al-hikma/auth`, which began as Nizam's `packages/auth`; Nizam adds its clearance, regions and need-to-know on top) and the audit chain from there; its [reuse guide](https://github.com/forhad-h/bayt-al-hikma/blob/main/docs/reuse-guide.md) says what to take in later plans. A new general-purpose module goes into bayt-al-hikma first, not into this repo.

**One server polls, many browsers watch.** Upstream feeds have strict quotas (anonymous OpenSky is about 400 requests a day). The API polls once on a schedule, honours rate limits, and fans the latest picture out to every operator over Server-Sent Events.

**The Yjs document is the source of truth for collaborative state.** Hocuspocus persists each map document to Postgres and, in the same transaction, rewrites a PostGIS projection (`map_annotations`) so the backend can query shapes with SQL (geofencing, reports) without parsing CRDT bytes.

### Where this deviates from the README, and why

| README says | We do | Why |
|---|---|---|
| Cerbos in the pitch and Phase 2, OPA in the security table and architecture | **Cerbos** for application authorization | Cerbos is built for app-level ABAC on resources (a track, a COA, a map) with derived roles and field-level output, which is exactly Phase 2. OPA stays an option for infrastructure policy (Kubernetes admission) in Plan 18, not for the app. |
| Mapbox GL JS | **MapLibre GL JS** | Same API family, open source, no access token, works with self-hosted tiles. That matters for air-gapped deployments. Cesium still arrives for 3D in Plan 17. |
| Next.js 14 | **Next.js 16** (App Router, React 19) | Current stable; 14 is past its support window. |
| tRPC and GraphQL | **Typed REST + SSE now**, shared zod schemas in `@nizam/core` | The slice needs two endpoints and a stream. We revisit tRPC when the domain services grow (Plan 11); GraphQL is dropped unless a client needs it. |
| Kafka + Flink from the start | **In-process poller now**, NATS JetStream or Kafka in Plan 07 | No point running a broker for one feed. The broker arrives with the al-Idrisi integration, where it carries real volume. |
| Redis for presence | **Yjs awareness** through Hocuspocus | Presence already rides the collaboration socket. Redis comes in when the collab server scales horizontally (Plan 18). |
| TimescaleDB in the base schema | **Plain PostGIS now**, TimescaleDB in Plan 06 | Nothing stores time series until track history lands. |
| shadcn/ui + Tailwind | **Plain CSS** for the first slice, shadcn/ui + Tailwind CSS v4 from Plan 05 | Kept the first PR small; the design system arrived with role-based UI composition. shadcn components live in `apps/web/src/components/ui`. |
| UNCLASS / FOUO / CONFIDENTIAL / SECRET | The shared codes: UNCLASSIFIED, CUI, CONFIDENTIAL, SECRET, TOP_SECRET | One vocabulary across the five platforms (bayt-al-hikma); FOUO is now CUI. |
| TimescaleDB in the stack | **Used when the database has it**; the Compose and CI images stay plain PostGIS | The hypertable is created by the migration when the extension is available, so swapping in `timescale/timescaledb-ha` needs no code change. |
| `tracks` table declares `classification` twice | Fixed when the table is created (Plan 06) | The second column becomes `security_label`; `classification` stays the track's identity class (e.g. "fighter"). |

## Plans

### Phase 1: Collaboration foundation

**✅ 00. Monorepo scaffold**
pnpm workspaces, TypeScript strict everywhere, ESLint, Vitest, GitHub Actions CI (lint, typecheck, unit and Postgres integration tests, production build, browser test). Docker Compose for Postgres + PostGIS. Layout: `apps/web` (Next.js), `apps/collab` (Hocuspocus), `apps/api` (Fastify), `packages/core` (domain model), `packages/feeds` (sensor adapters), `packages/db` (migrations, stores), `e2e` (Playwright).

**✅ 01. Shared operational map**
MapLibre map; operators draw points, lines and areas that sync live through Yjs; live cursors and "who's online" through Yjs awareness; labels and deletion; one map per room (`/?room=name`). Hocuspocus persists documents to Postgres with a PostGIS projection of every annotation. An offline basemap (Natural Earth, bundled) is used when the online style can't be reached.

**✅ 02. Live air picture**
`TrackSource` interface with an OpenSky adapter (anonymous or OAuth2 client credentials) and a synthetic source for offline work and tests. A server-side poller with exponential backoff and rate-limit handling feeds REST (`/api/tracks`) and SSE (`/api/tracks/stream`). Aircraft render as heading-rotated icons coloured by altitude, with a detail popup.

**✅ 03. Identity**
Keycloak (OIDC) in Docker Compose with a demo realm and operators (`infra/keycloak`); sign-in on the web app (authorization code + PKCE, `oidc-client-ts`); `packages/auth` verifies access tokens (signature from the realm's JWKS, issuer, per-service audience, expiry) for Hocuspocus `onAuthenticate` and for every API route, including the SSE stream (read with `fetch` so the token stays out of URLs). Presence is stamped server-side from the token: real names and stable colours derived from the account id. Short-lived tokens are renewed in the background and sent on the open collab socket (`onTokenSync`); the server asks for one before expiry and closes the map if none arrives; the SSE stream ends at expiry and reconnects. CI runs the browser test against a real Keycloak container; unit and integration tests use a local test issuer.

**⬜ 04. Voice and video (optional)**
WebRTC rooms per map using an open-source SFU (LiveKit), signalled through the API. Deferred until after Phase 2 unless needed for a demo.

### Phase 2: Role-based views

**✅ 05. Authorization with Cerbos**
Cerbos PDP in Compose, with policies in `infra/cerbos/policies` and policy tests (`pnpm policies:test`, run in CI). Operators carry a role (viewer, operator, supervisor), a clearance, regions and need-to-know compartments as Keycloak attributes mapped into their access tokens; rooms have a classification, a region and compartments (`packages/core/src/access.ts`; unknown room names are open and unclassified). `packages/authz` asks Cerbos and fails closed. Hocuspocus checks room access (read, draw, admin) on connect and on every renewed token: no read means refused, no draw means a read-only connection, and the server undoes changes to other operators' annotations unless the operator is a room admin (supervisor), and stamps every new annotation with its real author. The API filters the live picture by region and compartment and lists the rooms each operator may open. The web app asks before connecting, shows a "no access" screen with the rooms they can open, and composes the sidebar per role (no tools for viewers, supervision for supervisors, the air picture only with need-to-know for it), on shadcn/ui + Tailwind.

Plan 06 is split in two pull requests: labels first, then the track store and the new feeds, which take shared readers from bayt-al-hikma.

**✅ 06a. Classification**
Security labels on the shared codes (UNCLASSIFIED, CUI, CONFIDENTIAL, SECRET, TOP_SECRET) on annotations and tracks. Tracks: a source may label a track and its fields; a small classification guide (`packages/core/src/track-labels.ts`) raises labels per source. The API asks Cerbos which labels each operator may read in each slice of the picture, drops tracks above their clearance ("no read up"), withholds fields above it (set to null and listed in `redacted`), and sends the aggregate classification of what it sent. Annotations: a Yjs document reaches every client whole, so a room keeps annotations labelled up to its own classification in its document (`map-<room>`) and anything higher in a layer document per level (`map-<room>.<level>`), which Cerbos opens only to operators cleared for that level. The collab server refuses labels above a document's level and raises lower ones in a layer. The web app opens the layers the operator may, offers "Mark as" for new drawings, shows portion marks, marks withheld aircraft fields, and makes the banner the highest classification on screen.

**✅ 06b. Track store and earthquakes**
PostGIS `tracks` and `track_observations` tables from the README schema (the duplicate column fixed: `classification` is the identity class, `security_label` the label). Observations become a TimescaleDB hypertable where the database has the extension; plain PostGIS works without it. The API records every poll of the air picture (the labelled track as received, so reads redact exactly like the live picture), keeps 24 hours by default (`TRACK_HISTORY_HOURS`), and serves an aircraft's recent path (`/api/tracks/:source/:id/history`), which the map draws as a trail when an aircraft is clicked. Earthquakes come from a USGS summary feed read with `bayt-al-hikma/usgs` (conditional GET), polled like the air picture and sent on the same stream; they are open information (no compartment, still limited by region, role and label) and show in a Hazards panel. The source interface and poller are generic over feeds (`FeedSource`, `FeedPoller`). AIS waits for the shared AISStream parser in bayt-al-hikma.

**⬜ 07. al-Idrisi integration and event backbone**
An `IdrisiSource` that consumes al-Idrisi's normalized track stream. al-Idrisi publishes position event v1 on the Redis stream `idrisi.tracks` (its Plan 08); a reader for that stream is general-purpose (Ibn Sina reads upstream tracks too), so it goes into bayt-al-hikma first and this plan waits for it. Direct adapters stay as a fallback for standalone mode. Coalition multi-tenancy: per-tenant data isolation with Postgres row-level security.

### Phase 3: Track correlation and fusion

**✅ 08. Geofences and alerts**
Any area becomes a geofence from its editor, with a severity (info, warning, critical); it keeps its label and lives in its room's map or classified layer like any annotation. The projection gains `role` and `severity`. On every poll the API reads the geofences and checks the tracks with the index every platform shares (`bayt-al-hikma/geofence`: H3 covering, then an exact point-in-polygon test), raising one alert per entry. Since bayt-al-hikma v0.17.0 the index handles areas across the date line (an edge of more than 180° is read the short way round); the map stores every shape in -180..180, even when drawn on the next copy of the world, and draws it the short way round (`displayPath`). Each alert goes only to operators who may read the map the geofence is drawn on and may see the track, which arrives redacted like the live picture; the alert is marked with the higher of the two labels. Alerts come on the live stream and `GET /api/alerts`, and show in an Alerts panel.

**✅ 09. Track fusion service**
`services/fusion`: a Python (FastAPI) service doing probabilistic data association across feeds. Reports from feeds with stable ids (ADS-B) anchor track hypotheses; reports without (radar plots) are gated around each and weighted PDA style (Gaussian likelihood times feed reliability, normalised with a clutter term); the fused position is the inverse-variance combination; unclaimed plots become tracks of their own. Each fused track carries a confidence (the chance at least one contributing detection is real), its contributors with their weights, and the highest label of what went in. Per-feed models (position error, identified, reliability) live in `packages/feeds/src/fusion.ts`. `TRACK_SOURCE=fusion` fuses the synthetic aircraft with an exercise radar (noisy, anonymous plots plus clutter); `FusedSource` wraps any set of feeds. One cycle per poll, no motion model yet: a Kalman filter comes when a feed reports faster than the dashboard polls. CI runs the service's tests and a contract test against its container.

**✅ 10. Anomaly detection** (the entity graph moved to Ibn Sina)
The API watches every poll of the air picture for three anomalies: a sharp course change (over 60° within a minute, for tracks faster than 50 m/s, one alert per turn), a track going dark (it stops reporting while well inside the picture, more than 0.3° from the edge, so aircraft flying out don't count; cleared when it returns), and a feed falling silent (a poll that had tracks comes back empty). Each goes only to operators who may see the track, which arrives redacted like the live picture; a feed's silence goes to anyone with a scope. Anomalies come on the live stream and `GET /api/anomalies`, and show under Alerts. `SYNTHETIC_ANOMALIES=1` makes the synthetic feed turn one aircraft back every minute and silence another for 45 s every 135 s. Dark ships wait for the shared AIS reader. Under the shared plan between the five platforms, the entity graph (Neo4j or Memgraph, with a graph view) belongs to Ibn Sina; Nizam will show it once that exists.

### Phase 4: Mission planning

**✅ 11. Courses of Action**
Plans are written together in the room's own map document (Yjs): a title, a summary as shared text (two people typing in different places both keep their words), phases with planned start and end, and links to drawings on the map (clicking one flies there). A Courses of action panel lists them with their status and draws the phases as a timeline. Decisions are kept outside the CRDT in an append-only `coa_decisions` table: operators who may draw submit and withdraw; room supervisors approve, reject or reopen, but never a plan they submitted themselves. Each decision is a compare-and-set on the current status under a lock, so two supervisors deciding at once can't both win, and it records the plan as the collab server last saved it with its digest; a plan edited after a decision is flagged, and the record keeps the version decided on. A plan under review or approved is locked in the panel. Not done: scrubbing the map along a plan's timeline (map history now exists, Plan 16), and server-side ownership checks on plan edits (any operator who may draw can edit a draft, as with a shared document).

**✅ 12. Analysis and briefing** (all but the AI-written situation reports)
Side-by-side COA scoring, Monte Carlo wargaming, LLM-generated situation reports from the current picture, decision briefing PDF export.
Done: the **Compare plans** panel. The room agrees weighted criteria (1 to 5; a starter set is one click) and scores each plan 1 to 5 against each, in the map document (`coa-criteria`, `coa-scores`), so the team scores together; totals are weighted percentages with a rank. Each phase can carry a chance it works and how far it may run over; `wargame()` in `@nizam/core` runs each plan 2,000 times (an overrun pushes back the phases planned after it), seeded from the plan so everyone sees the same numbers, and gives the chance it works, the chance it is on time, the 90th-percentile finish and the weakest phase. **Decision briefing** puts plans, scores, wargames and decisions on one page marked with the room's classification top and bottom, and prints on its own, so the browser's print dialog saves it as a PDF. Left: AI-written situation reports, which need a model API key. The seeded random generator and quantile helper are general-purpose and could move to bayt-al-hikma.

### Phase 5: Air-gap and resilience

**🟡 13. Offline-first client** (local copies and queued edits done; app shell and tile packages left)
y-indexeddb for local document storage; queued edits sync on reconnect; offline tile packages (PMTiles) alongside the bundled basemap.
Done: every map document an operator opens (the room and each classified layer they may open) is also kept in the browser with y-indexeddb, per operator and document (`apps/web/src/lib/localCopy.ts`). The map shows this device's copy before the server answers and while it can't be reached; edits made meanwhile are kept there and sent on reconnect, where the collab server checks them like any other change. The sidebar says when it is showing the device's copy and how many edits wait. Signing out deletes every copy on the device, and a layer the access check no longer lists (clearance or need-to-know changed) loses its copy. Left: a service worker so the app itself opens with no network at all (today the page, sign-in and API still need the network), and PMTiles packages.

**⬜ 14. Air-gap transfer**
Sneakernet sync: export and import signed bundles of Yjs updates and track history for one-way transfer (USB, data diode).

**✅ 15. Audit log**
An `audit_log` table where each row's hash covers the previous row's hash and its own content (the chain from `bayt-al-hikma/audit`, shared with al-Idrisi), so changing, removing or reordering a row shows up when the chain is checked. A trigger refuses updates, deletes and truncation for every role; one advisory lock serialises writers, so the API and the collab server append to the same chain. The API records every request (who, route, resource, allowed, refused or failed); the collab server records maps opened or refused, renewals refused and changes it put back. Writes are queued so a slow database never holds up a request. Cleared supervisors read it at `GET /api/audit` (Cerbos `audit_log` resource) and check it at `GET /api/audit/verify`; `pnpm audit:verify` checks it straight from the database. The **Audit log** screen (`/audit`, linked from the sidebar of those who may read it) lists entries newest first, filters by operator, pages back and runs the chain check. Shipping the log to the shared OpenObserve setup comes with Plan 18's telemetry.

### Phase 6: After-action and production

**✅ 16. Replay and after-action review** (all but the AI-drafted review)
Done: **Replay** in the Air picture panel scrubs or plays (1×, 10×, 60×) the recorded air picture over the span the track store keeps. The API (`GET /api/replay`, `GET /api/replay/picture?at=`) gives each track's latest report at that moment (dropping tracks silent for longer than three polls, at least three minutes) and filters and redacts it for the operator exactly as the live picture; the banner follows what is on screen, and the map shows a replay marker. The map's drawings replay too: every save of a map document also keeps a snapshot (`document_snapshots`, pruned with the track history), and `GET /api/replay/map?room=&at=` serves the room's drawings as they stood then, from the room's document and the classified layers the operator may open now. Geofence alerts and anomalies are kept as raised (`picture_events`, pruned with the track history), and `GET /api/replay/events?room=&from=&to=` puts them on the replay timeline with the decisions on the room's courses of action: each alert or anomaly only if the operator could have seen it live, redacted the same way. Clicking a mark goes to that moment. The panels' editing stays live. **After-action reviews** are written together in the room's document like courses of action: a title, the period under review and shared notes. **Add the record** appends that period's alerts, anomalies and plan decisions, with counts, written as someone cleared only to the room's level would see them (`level=` on the events route: callsigns and other fields above it withheld) and leaving out anything labelled above the room, with a count, since the notes are read by everyone in it. **Replay this period** starts replay at its beginning, and a review downloads as Markdown for a briefing.
Still to do: the AI-drafted AAR, which needs a model API key from Forhad.

**⬜ 17. 3D and GPU layers**
Cesium 3D view and deck.gl layers (heatmaps, hexbins, paths) for dense pictures.

**⬜ 18. Production readiness**
OpenTelemetry tracing, metrics and logs (Grafana, Tempo, Loki); k6 load tests (1,000 concurrent operators); Helm charts, ArgoCD, multi-region active-active with Redis-backed Hocuspocus scaling; chaos drills; WCAG 2.1 AA audit; i18n including RTL; ADRs.
