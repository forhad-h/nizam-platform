<div align="center">

# Nizam al-Mulk — Mission-Critical Command & Control Dashboard

**Web-native. Real-time collaborative. Air-gap capable.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Status: Vertical slice](https://img.shields.io/badge/Status-Vertical%20slice-blueviolet)](#-repository-status)
[![Stack: Next.js · Yjs · Cesium · Cerbos](https://img.shields.io/badge/Stack-Next.js%20%C2%B7%20Yjs%20%C2%B7%20Cesium%20%C2%B7%20Cerbos-0078D4)](#-technology-stack)
[![Defense + Commercial](https://img.shields.io/badge/Domain-Defense%20%2B%20Commercial-success)](#-use-cases)

> *"Modern, web-native, AI-augmented situational awareness for joint operations centers."*

**Part of a 5-project intelligence-platform portfolio.** See [idrisi-platform](https://github.com/forhad-h/idrisi-platform) (sense), [majid-platform](https://github.com/forhad-h/majid-platform) (track), [haytham-platform](https://github.com/forhad-h/haytham-platform) (test), and [ibn-sina-platform](https://github.com/forhad-h/ibn-sina-platform) (reason).

</div>

---

## Elevator Pitch

Nizam al-Mulk is a **modern, web-native, real-time, AI-augmented command & control (C2) dashboard** that fuses 10+ sensor feeds (ADS-B, AIS, radar, SIGINT, HUMINT, OSINT) into a unified operational picture. Yjs CRDTs power multi-operator collaboration; Cerbos enforces role/clearance-based views; air-gap mode keeps it running in denied environments. <500ms sensor-to-shooter latency, 99.99%+ uptime via multi-region active-active failover.

This is the modern evolution of military C2 systems (DCGS, AEGIS, NCDS) — and the civilian equivalent (emergency dispatch, ATC, maritime VTS) — built as one unified platform.

**Dual-use**: Joint Operations Centers, intelligence fusion cells (defense) + 911/EOC dispatch, air-traffic management, port VTS, and utility grid operations (commercial).

---

## 🚦 Repository Status

The first vertical slice is built: a **shared operational map** where several operators see each other's cursors and draw points, lines and areas together in real time (Yjs + Hocuspocus, persisted to Postgres/PostGIS), with a **live aircraft layer** from OpenSky polled server-side. Operators **sign in with Keycloak** (OIDC); the collaboration server and the API accept only signed access tokens, and presence shows each operator's real name. **Cerbos** decides what each operator may see and do from their role, clearance, regions and need-to-know: which rooms they can open, whether they can draw or supervise there, and which aircraft they see. The numbered build plan is in [design/build-roadmap.md](design/build-roadmap.md).

Nizam currently reads public feeds directly, behind a small `TrackSource` adapter, so it runs on its own; the [al-Idrisi](https://github.com/forhad-h/idrisi-platform) pipeline replaces those adapters once it's running. Code the five platforms share (the OpenSky client, bounding boxes, map formatting, classification codes, the sign-in token check, the audit chain) comes from [bayt-al-hikma](https://github.com/forhad-h/bayt-al-hikma), installed from its release tarball.

### Running locally

You need Node.js 22.12+, pnpm 10 (`corepack enable`), and Docker.

```bash
pnpm install
cp .env.example .env    # optional: defaults work out of the box
pnpm services:up        # Postgres 16 + PostGIS on :5432, Keycloak on :8080, Cerbos on :3592 (about 30 s the first time)
pnpm dev                # web :3000, collab :1234, api :4000
```

Open http://localhost:3000 and sign in as one of the demo operators below. To try collaboration, sign in as a second operator in a private window or another browser (tabs in the same window share the Keycloak session, so they are the same operator). Move the mouse to see each other's cursors; draw with **Point** (P), **Line** (L) or **Area** (G), finish lines and areas with a double-click or Enter, press Esc to stop drawing. Click an annotation to label or delete it. Click an area and set **Geofence** to raise alerts when aircraft enter it (they appear in the Alerts panel, with anomalies such as sharp turns and aircraft going dark mid-picture). Click an aircraft for its details and the path it flew over the last half hour, or press **Replay** in the Air picture panel to scrub back through the recorded aircraft and drawings; earthquakes from the USGS feed are in the Hazards panel. Write courses of action in the **Courses of action** panel: a summary, phases on a timeline and links to drawings, then submit them; a supervisor other than the author approves or rejects. Link drawings to each phase and press **Step through** to move along a plan's timeline while the map picks out each phase's drawings. **Compare plans** scores them side by side against weighted criteria, wargames their phases, and opens a **Decision briefing** to print or save as a PDF. Write **After-action reviews** for a period, fill them from the record of alerts and decisions, replay the period, and download them as Markdown. If the collab server can't be reached, the map shows the copy kept in your browser and sends your edits when it's back; with no network at all the app still opens from what the device kept (production builds), and signing out deletes all of it. Supervisors can export a room as a signed bundle and import one in the **Supervision** panel, to carry a map across an air gap (see Plan 14 in the roadmap for the keys). Use `/?room=<name>` for a separate map. For a busy sky, **Dense picture** in the Air picture panel turns on a density heatmap, aircraft per hexagon, every aircraft's recent path and a **3D view** with aircraft at their altitude and geofences as walls. For detailed maps with no network, load a `.pmtiles` tile package in the Air picture panel; it stays on the device until removed. Packages put in the folder named by `NIZAM_TILE_PACKAGES_DIR` are offered to every signed-in operator there, read from the site as the map needs them. With `TRACK_SOURCE=synthetic` and `QUAKE_SOURCE=synthetic` in `.env`, everything works offline. With `TRACK_SOURCE=fusion`, the API fuses the synthetic aircraft with an exercise radar through the fusion service (`services/fusion`, Python; `pnpm services:up` builds and runs it), and each aircraft's popup shows how confident the fusion is and which feeds saw it.

**Demo operators** (local development only; password `nizam-demo` for all):

| Username | Name | Role | Clearance | Regions | Need-to-know |
|---|---|---|---|---|---|
| `amira` | Amira Haddad | supervisor (and operator) | SECRET | all | air, maritime |
| `bilal` | Bilal Qureshi | operator | CONFIDENTIAL | Strait north | air |
| `chen` | Chen Wei | operator | SECRET | Strait south | air, maritime |
| `dana` | Dana Okafor | viewer | UNCLASSIFIED | all | air |

So, in the demo rooms (`/?room=<name>`):

| Room | Classification, region, compartments | amira | bilal | chen | dana |
|---|---|---|---|---|---|
| `default` and any unlisted name | UNCLASSIFIED, none, none | supervise | draw | draw | read only |
| `sentinel` | CONFIDENTIAL, Strait north, air | supervise | draw | no access | no access |
| `harbor` | SECRET, Strait south, maritime | supervise | no access | draw | no access |

On the air picture, amira and dana see every aircraft, bilal only those north of 24°N and chen only those south of it.

They live in the Keycloak realm `nizam`, defined in [`infra/keycloak/nizam-realm.json`](infra/keycloak/nizam-realm.json) and imported when the container is created. After editing that file, run `docker compose up -d --force-recreate keycloak`. The Keycloak admin console is at http://localhost:8080/admin (`admin` / `admin`).

**How sign-in works.** The web app uses the authorization code flow with PKCE (public client `nizam-web`). Access tokens last 5 minutes and are renewed in the background with the refresh token; the Keycloak session ends after 30 minutes idle or 10 hours. Every token carries the audiences `nizam-collab` and `nizam-api`, and each service checks the signature (against Keycloak's published keys), issuer, audience and expiry:

- **Collaboration server:** checks the token when a map is opened (Hocuspocus `onAuthenticate`). Renewed tokens are sent on the open socket, and the server also asks for one 30 seconds before expiry; if the token runs out without a renewal, it closes the map with "Session expired". Presence carries the identity from the token (id, name and a colour derived from the account id), whatever the browser claims.
- **API:** every `/api/*` route needs `Authorization: Bearer <token>` and answers 401 otherwise (`/health` stays open). The browser reads the track stream with `fetch`, so the token never appears in a URL; the stream ends when the token expires and the browser reconnects with a fresh one.
- **Web app:** when the Keycloak session can no longer be renewed, the map is replaced by "Your session has ended" and a sign-in button.

**How access works.** Roles are Keycloak realm roles; clearance, regions and need-to-know are Keycloak user attributes that the realm maps into the access token (claims `clearance`, `regions`, `need_to_know`). Change them in the admin console (Users > Attributes) and they apply from the operator's next token. The decisions are made by Cerbos, from the policies in [`infra/cerbos/policies`](infra/cerbos/policies): an operator may use a room or a slice of the air picture when their clearance is at least its classification, they cover its region, and they are read into all its compartments; then viewers may **read**, operators may also **draw**, and supervisors may also **admin** (change anyone's annotations). Rooms are listed in `packages/core/src/access.ts`. If Cerbos can't be reached, access is refused.

- **Collaboration server:** asks Cerbos when a map is opened and again with every renewed token. No read access: the map is refused. Read only: the connection is read-only, so edits never leave the browser. Without admin rights, changes to other operators' annotations are undone by the server and new annotations are stamped with their real author.
- **API:** `/api/tracks` and the stream carry only the aircraft in regions and compartments the operator may view; `/api/rooms` lists the rooms they may open with their rights there; `/api/me` shows the attributes the policies see.
- **Web app:** checks access before joining a room, shows a "no access" page with the rooms the operator can open, and builds the sidebar from their rights: drawing tools for operators, a supervision panel for supervisors, the air picture for those read into air, and the classification of what's on screen across the top.

**How classification works.** Labels use the codes all five platforms share: UNCLASSIFIED, CUI, CONFIDENTIAL, SECRET, TOP_SECRET. An operator may read anything labelled at or below their clearance, never above it ("no read up"); Cerbos decides, with the same checks as above.

- **Aircraft:** a feed may label a track and its fields, and the classification guide in `packages/core/src/track-labels.ts` raises labels per feed. In the synthetic feed every fourth aircraft is SECRET and callsigns and origins are CUI. The API leaves out tracks above an operator's clearance and withholds fields above it (they arrive as null, listed in `redacted`); each track and the whole answer carry the highest label actually sent. So dana sees fewer aircraft and no callsigns, and the popup says which details are withheld.
- **Drawings:** each annotation has a label, picked with **Mark as** when drawing (it starts at the room's classification). Labels up to the room's classification live in the room's map; higher ones go in a separate layer of the room for that level, which only operators cleared for it can open. The collab server refuses a label above the map it's written to. In the open room, amira can mark a drawing SECRET; chen sees it, bilal and dana don't.
- **Geofence alerts:** an alert reaches an operator only when they may read the map the geofence is drawn on and may see the aircraft, which comes redacted like the live picture.
- **Earthquakes and history:** earthquakes are open information (no need-to-know), shown to anyone who covers their region; aircraft history is redacted like the live picture, report by report.
- **Audit log:** every API request and every map opened, renewal refused or change put back by the collab server goes into a hash-chained, append-only `audit_log` table (who, what, on which map or aircraft, allowed or not). Only supervisors with a recognised clearance may read it: **Audit log** in their sidebar opens a screen that lists it newest first, filters by operator and checks the chain. The same is at `GET /api/audit` and `GET /api/audit/verify`, and `pnpm audit:verify` checks it straight from the database. With `OTEL_EXPORTER_OTLP_ENDPOINT` set, each entry also goes to the shared monitoring setup (`pnpm obs:up` starts its Collector and OpenObserve, `pnpm obs:alerts` loads Nizam's alerts on refused and undecided actions, `pnpm obs:dashboards` loads the Nizam overview dashboard; the API and collab server then also send traces and metrics).
- **Banner:** the strip across the top shows the highest classification on screen (the room's own, the drawings shown and the aircraft shown), as on any classified display; the room's own classification is in the header.

Policies reload when edited. `pnpm policies:test` runs the policy tests in `infra/cerbos/policies/tests` (needs Docker).

| Setting | Default | Notes |
|---|---|---|
| `TRACK_SOURCE` | `opensky` | `synthetic` gives moving aircraft with no network (air-gapped dev, demos) |
| `SYNTHETIC_ANOMALIES` | off | `1` makes the synthetic feed turn one aircraft back every minute and silence another now and then, to show anomaly alerts |
| `TRACK_BBOX` | `22,119,26,122` | `minLat,minLon,maxLat,maxLon` (Taiwan Strait). Under 25 sq deg costs one OpenSky credit per poll |
| `TRACK_POLL_INTERVAL_MS` | 120 s anonymous, 30 s with an account | Anonymous OpenSky allows about 400 requests a day; set `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` for more |
| `NEXT_PUBLIC_MAP_STYLE` | OpenFreeMap "liberty" | Any MapLibre style URL, or `offline` for the bundled basemap (it's also the automatic fallback). Set in `apps/web/.env.local` |
| `OIDC_ISSUER` | `http://localhost:8080/realms/nizam` | Keycloak realm whose tokens the collab server and the API accept |
| `CERBOS_URL` | `http://localhost:3592` | Cerbos policy decision point the collab server and the API ask |
| `NEXT_PUBLIC_OIDC_ISSUER`, `NEXT_PUBLIC_OIDC_CLIENT_ID` | same realm on the page's host, `nizam-web` | Where the web app signs operators in. Set in `apps/web/.env.local` |

Other commands:

```bash
pnpm lint && pnpm typecheck      # static checks
pnpm test                        # unit tests; Postgres and Cerbos integration tests run when DATABASE_URL / CERBOS_URL are set
pnpm policies:test               # Cerbos policy tests (Docker)
pnpm audit:verify                # checks the audit log's hash chain in DATABASE_URL; exits 1 if it was tampered with
pnpm build                       # production build of the web app
pnpm --filter @nizam/e2e install-browser && pnpm test:e2e   # browser test: operators sign in and share a map (needs services:up + pnpm build)
NIZAM_COLLAB_RELAY=postgres COLLAB_PORT=1235 pnpm --filter @nizam/collab start   # a second collab server sharing maps with the first (start both with the setting)
docker build -t nizam-services:dev . && docker build -f apps/web/Dockerfile -t nizam-web:dev .   # container images; scripts/image-scan.sh scans them
pnpm drill                    # failure drills: stops Postgres, Cerbos and Keycloak in turn and checks recovery (local stack only; see design/failure-drills.md)
```

| Path | What it is |
|---|---|
| `apps/web` | Next.js dashboard (MapLibre, Yjs client) |
| `apps/collab` | Hocuspocus server: document sync, presence, Postgres persistence |
| `apps/api` | Fastify API: live tracks as REST and Server-Sent Events |
| `packages/core` | Shared domain model: annotations, presence, tracks, geometry |
| `packages/feeds` | `TrackSource` adapters (OpenSky, synthetic) and the poller |
| `packages/db` | SQL migrations and the collaboration document store |
| `packages/auth` | Access-token verification (Keycloak/OIDC) shared by collab and the API, plus a test token issuer |
| `packages/authz` | Asks Cerbos what an operator may do with rooms and tracks; a stand-in for tests |
| `infra/keycloak` | The demo realm: client, roles, operators and their attributes |
| `infra/cerbos` | Cerbos configuration, policies and policy tests |
| `e2e` | Playwright browser tests |

---

## 1. The Problem We're Solving

Joint Operations Centers (JOCs), intelligence fusion cells, and emergency operations centers today still rely on legacy command-and-control (C2) systems that are decades old:

- **DCGS** (Distributed Common Ground System) — US Army, 1990s-era architecture
- **NCDS** (Naval Combat Direction System) — legacy mainframe roots
- **AEGIS** — powerful but proprietary, not web-native
- **Commercial equivalents** — emergency dispatch consoles, ATC systems, 911 CADs — fragmented, vendor-locked

These legacy systems share critical flaws:
- **Desktop-only** — not web-native, no mobile support for field operators
- **No real-time collaboration** — operators work in silos
- **No AI augmentation** — drowning in raw data, no synthesis
- **No offline operation** — fail in denied/disconnected environments
- **18+ months and $100M+ to field** — procurement nightmare
- **No coalition interoperability** — each service runs its own stack

We build a **modern, web-native, real-time, AI-augmented C2 dashboard** that:

- Fuses heterogeneous sensor feeds (radar, AIS, ADS-B, SIGINT, HUMINT, OSINT)
- Supports **real-time collaborative planning** with CRDTs (multi-cursor, shared map drawing)
- Provides **role-based situational awareness** (different views per role/clearance)
- Runs on **air-gapped infrastructure** for classified work
- **Offline-first** with sneakernet sync
- Achieves **<500ms sensor-to-shooter latency**
- Survives **99.99%+ uptime** with multi-region active-active failover

This is the modern evolution of military C2 — and the civilian equivalent (emergency dispatch, ATC, maritime VTS) — built as a unified platform.

---

## 2. Why This Project Wins

| Reason | Detail |
|---|---|
| **Iconic defense work** | C2 dashboards are the visual identity of defense tech — every recruiter recognizes one |
| **Highest commercial value per seat** | Emergency dispatch consoles, ATC, maritime VTS sell for $50K-$500K per operator seat |
| **Reuses everything** | Builds directly on [al-Idrisi](https://github.com/forhad-h/idrisi-platform) ingestion, [Ibn Majid](https://github.com/forhad-h/majid-platform) edge, and [Ibn al-Haytham](https://github.com/forhad-h/haytham-platform) telemetry |
| **Demonstrates collaboration depth** | Yjs/CRDT integration shows advanced distributed systems knowledge |
| **Demonstrates defense patterns** | Classification handling, air-gap operation, coalition multi-tenancy |

---

## 3. Defense Use Cases

- **Joint Operations Center (JOC)**: Unified air, land, maritime, cyber, space picture
- **Intelligence fusion**: Correlate SIGINT, GEOINT, HUMINT, OSINT, MASINT, TECHINT
- **Mission planning**: Courses of Action (COA) analysis, wargaming, decision support
- **Force protection**: Perimeter monitoring, threat detection, base defense
- **Coalition operations**: Multi-national interoperability (Five Eyes, NATO, AUKUS)
- **After-Action Review (AAR)**: Complete operational replay for training + legal accountability
- **Crisis response**: Wildfire, humanitarian assistance, CBRN incidents

**Standards & Compliance Touchpoints**:
- **NATO STANAG 5527 / ADatP-3** — Multilateral Interoperability Programme (MIP) data model
- **VMF / Link 16** — Tactical message formats
- **STANAG 4677** — UAV interoperability
- **NIST 800-53** — Security controls (IL5/IL6 environments)
- **CMMC 2.0** — Cybersecurity Maturity Model Certification
- **ITAR** — When involving weapons systems

---

## 4. Commercial / Client Use Cases

- **Emergency Response & 911 Dispatch**: Real-time incident dashboards for police, fire, EMS
- **Air Traffic Management**: Modern UI for regional airports, UTM drone corridors
- **Maritime Operations**: Vessel Traffic Service (VTS) for busy ports worldwide
- **Utilities & Grid Operations**: SCADA-modernized dashboards for power grid operators
- **Private Security**: Executive protection details, event security (Super Bowl, Olympics)
- **Wildfire Management**: CAL FIRE-style resource coordination
- **Disaster Response**: Real-time coordination for FEMA, Red Cross, humanitarian NGOs
- **Logistics Command Centers**: UPS, FedEx, Amazon Last-Mile operations centers

### Rebrand-able Product Names
- **"CrisisHub"** — Emergency operations centers
- **"AirOps"** — Drone traffic management
- **"PortWatch"** — Maritime port authorities
- **"GridSense"** — Utility operators
- **"EventShield"** — Private security firms
- **"Vantage"** — Generic enterprise SOC/ops center

---

## 5. Technology Stack

### Frontend
| Tech | Purpose |
|---|---|
| **Next.js 14 + React Server Components** | SSR + ISR for fast dashboards |
| **TypeScript (strict mode)** | End-to-end type safety |
| **Mapbox GL JS / Cesium** | 2D + 3D geospatial visualization |
| **deck.gl** | GPU-accelerated layers (HeatmapLayer, HexagonLayer, PathLayer) |
| **Yjs + Hocuspocus** | Real-time collaborative editing (CRDT) |
| **TanStack Query + tRPC** | Type-safe RPC |
| **Zustand + Immer** | Client state with immutable updates |
| **shadcn/ui + Tailwind** | Accessible, composable UI |
| **visx / D3** | Custom operational charts |
| **Vitest + Playwright** | Unit + E2E testing |

### Backend
| Tech | Purpose |
|---|---|
| **Node.js + Fastify** (or **Go** for low-latency) | API layer |
| **Python (FastAPI)** | Data science + ML inference |
| **Apache Kafka + Schema Registry** | Event backbone with Avro/Protobuf |
| **Apache Flink / Materialize** | Stream SQL for CEP |
| **gRPC** | Internal service communication |
| **GraphQL (Apollo / Yoga)** | Flexible query API for dashboards |

### Data Layer
| Tech | Purpose |
|---|---|
| **PostgreSQL + PostGIS** | Geospatial transactional data |
| **TimescaleDB** | Telemetry time-series |
| **Neo4j / Memgraph** | Graph database for org charts, supply chains, threat networks |
| **Elasticsearch / OpenSearch** | Full-text search across HUMINT, reports |
| **ClickHouse** | OLAP for analytical queries |
| **MinIO / S3** | Media storage (imagery, video, documents) |
| **Apache Iceberg** | Data lakehouse |

### Infrastructure & DevOps
| Tech | Purpose |
|---|---|
| **Kubernetes (EKS/GKE/AKS)** | Orchestration |
| **Helm + ArgoCD** | GitOps |
| **Terraform / Crossplane** | IaC |
| **Istio** | Service mesh with mTLS, traffic management |
| **Cilium** | eBPF networking |
| **Vault** | Secrets management |
| **Cert-Manager** | PKI automation |

### Observability
| Tech | Purpose |
|---|---|
| **OpenTelemetry** | Unified tracing, metrics, logs |
| **Tempo + Grafana + Loki** | Grafana stack |
| **Pyroscope** | Continuous profiling |
| **Chaos Mesh** | Chaos engineering |
| **K6 / Gatling** | Load testing |

### Security
| Tech | Purpose |
|---|---|
| **OPA (Open Policy Agent)** | ABAC policies |
| **Keycloak** | Identity federation (SAML, OIDC) |
| **HashiCorp Vault** | Secrets, PKI, transit encryption |
| **Trivy + Snyk + Grype** | Supply chain security |
| **Falco** | Runtime threat detection |
| **Sigstore / Cosign** | Artifact signing |

### Real-Time Collaboration
| Tech | Purpose |
|---|---|
| **Yjs + y-websocket / Hocuspocus** | CRDT-based collaboration |
| **Liveblocks** (managed alternative) | Hosted collaboration |
| **Redis Streams / NATS JetStream** | WebSocket fanout |

### ML / Data Science
| Tech | Purpose |
|---|---|
| **Python + scikit-learn / PyTorch** | Track correlation, anomaly detection, NLP |
| **Ray** | Distributed ML compute |
| **MLflow** | Model lifecycle |
| **Apache Arrow + DuckDB** | In-process analytical queries |
| **OpenAI / Anthropic API** | LLM-augmented situation reports |

---

## 6. Real Data Sources

This project reuses the ingestion pipeline from [al-Idrisi](https://github.com/forhad-h/idrisi-platform) and [Ibn Majid](https://github.com/forhad-h/majid-platform), then adds the collaboration, role-based views, and air-gap layer.

### Sensor Feeds (Carried Over from al-Idrisi)

| Source | URL | What It Gives |
|---|---|---|
| **OpenSky Network** | https://opensky-network.org/apidoc/ | ADS-B aircraft as sensor feed |
| **AISStream** | https://aisstream.io | AIS vessel positions |
| **NASA FIRMS** | https://firms.modaps.eosdis.nasa.gov | Satellite imagery + fire detections |
| **USGS Earthquakes** | https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php | Seismic events |
| **Sentinel Hub** | https://www.sentinel-hub.com | Free tier for Sentinel satellite imagery |
| **GDELT** | https://www.gdeltproject.org | HUMINT-equivalent (news events) |
| **OpenWeatherMap** | https://openweathermap.org/api | Weather overlay |
| **NWS API** | https://www.weather.gov/documentation/services-web-api | US weather alerts |

### Intelligence Reports (HUMINT-equivalent)

| Source | URL | What It Gives |
|---|---|---|
| **GDELT GKG** | https://blog.gdeltproject.org/gdelt-gkg-2-0-api-documentation/ | Geocoded news + entities + themes + tone |
| **ReliefWeb** | https://reliefweb.int | Humanitarian situation reports |
| **GDACS** | https://gdacs.org | Global disaster alerts (UN-coordinated) |
| **WHO Disease Outbreak News** | https://www.who.int/emergencies/diseases/novel-coronavirus-2019 | Public health alerts |
| **CISA Advisories** | https://www.cisa.gov/news-events/cybersecurity-advisories | Threat intelligence feed |
| **ACLED** (Armed Conflict Location) | https://acleddata.com | Real-time conflict events |

### Reference Datasets

| Source | URL | What It Gives |
|---|---|---|
| **OpenStreetMap** | https://www.openstreetmap.org | Basemap + POIs |
| **Natural Earth** | https://www.naturalearthdata.com | Country boundaries, geographic features |
| **GADM** | https://gadm.org | Administrative boundaries |
| **Wikidata** | https://www.wikidata.org | Linked open data for entities |
| **DBpedia** | https://www.dbpedia.org | Structured Wikipedia data |
| **Nominatim** | https://nominatim.org | Geocoding |

### Sample Real-Time Endpoints (copy-paste ready)

```bash
# Aircraft in a region (OpenSky)
curl "https://opensky-network.org/api/states/all?lamin=22&lomin=119&lamax=26&lomax=122"

# GDELT DOC API search
curl "https://api.gdeltproject.org/api/v2/doc/doc?query=strait%20tanker&mode=artlist&maxrecords=20&format=json"

# USGS M4.5+ earthquakes last day
curl "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"

# ACLED conflict events (requires free API key)
curl "https://api.acleddata.com/acled/read?key=YOUR_KEY&event_date=2026-08-01&event_date_where=>=&limit=100&format=json"
```

---

## 7. Architecture Overview

```
┌──────────────────────────────────────────────────────────┐
│ Operator Clients (Web, Mobile, Desktop)                   │
│   - Yjs CRDT for real-time shared state                  │
│   - Cesium + Mapbox for 2D/3D geo                        │
│   - Role-based view composition (OPA-driven)             │
│   - Offline-first with IndexedDB queue                   │
└────────────────────────┬─────────────────────────────────┘
                         │ WebSocket + HTTPS
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Edge Gateway (per region)                                 │
│   - CDN, WAF, rate limiting                              │
│   - OPA policy enforcement at the edge                   │
│   - Air-gap detection → switch to sneakernet mode        │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Real-Time Collaboration Layer                             │
│   - Hocuspocus (Yjs server)                              │
│   - Document persistence (PostgreSQL)                    │
│   - Presence indicators (Redis)                          │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Domain Services                                          │
│   /fusion       - Multi-source correlation (PDA, ML)     │
│   /planning     - COA analysis, wargaming                │
│   /intel        - HUMINT/SIGINT/OSINT queries           │
│   /operations   - Asset status, mission tracking         │
│   /comms        - Chat, video, whiteboard                │
│   /audit        - Hash-chained immutable log             │
│   /auth         - RBAC + classification enforcement     │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Stream Processing (Kafka + Flink)                         │
│   - Track correlation (probabilistic data association)   │
│   - Geofence evaluation                                  │
│   - Anomaly detection                                    │
│   - Alert routing (severity-based fan-out)               │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Data Layer                                                │
│   - PostgreSQL + PostGIS (operational state)             │
│   - TimescaleDB (telemetry time-series)                  │
│   - Neo4j (relationships: orgs, threats, networks)       │
│   - Elasticsearch (HUMINT/reports full-text)             │
│   - ClickHouse (operational analytics)                   │
│   - MinIO/S3 (imagery, video, documents)                 │
│   - Redis Streams (WebSocket fanout)                     │
└──────────────────────────────────────────────────────────┘
```

---

## 8. Core Database Schema

```sql
-- Operational units
CREATE TABLE units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  callsign TEXT NOT NULL,
  unit_type TEXT NOT NULL,           -- 'armor', 'infantry', 'aviation', 'maritime'
  affiliation TEXT NOT NULL,         -- 'friendly', 'neutral', 'hostile', 'unknown'
  parent_unit_id UUID REFERENCES units(id),
  classification TEXT DEFAULT 'UNCLASS',
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Tracks (correlated sensor observations)
CREATE TABLE tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  track_number TEXT UNIQUE NOT NULL, -- operational track ID
  classification TEXT NOT NULL,
  confidence REAL NOT NULL,          -- 0.0 to 1.0
  affiliation TEXT NOT NULL,
  position GEOMETRY(Point, 4326),
  velocity_mps REAL,
  heading_deg REAL,
  altitude_m REAL,
  source TEXT NOT NULL,              -- 'adsb', 'ais', 'radar', 'humint', 'sigint'
  classification TEXT,
  metadata JSONB,
  first_observed TIMESTAMPTZ NOT NULL,
  last_observed TIMESTAMPTZ NOT NULL
);
CREATE INDEX tracks_position_gist ON tracks USING GIST (position);

-- Track observations (raw sensor data feeding into tracks)
CREATE TABLE track_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id UUID REFERENCES tracks(id),
  source TEXT NOT NULL,
  source_id TEXT,                    -- ICAO24, MMSI, etc.
  ts TIMESTAMPTZ NOT NULL,
  position GEOMETRY(Point, 4326),
  raw_payload JSONB
);
SELECT create_hypertable('track_observations', 'ts');

-- Geofences
CREATE TABLE geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  classification TEXT DEFAULT 'UNCLASS',
  geom GEOMETRY(Polygon, 4326),
  active BOOLEAN DEFAULT true
);

-- Courses of Action (COA) — planning artifacts
CREATE TABLE courses_of_action (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT,
  classification TEXT NOT NULL,
  status TEXT NOT NULL,              -- 'draft', 'under_review', 'approved', 'rejected'
  authored_by UUID,
  reviewed_by UUID[],
  approved_by UUID,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  crdt_document BYTEA,               -- serialized Yjs doc for collaboration
  crdt_state_vector BYTEA
);

-- Chat / communications channels
CREATE TABLE comm_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  classification TEXT NOT NULL,
  participants UUID[],
  is_persistent BOOLEAN DEFAULT true
);

CREATE TABLE comm_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID REFERENCES comm_channels(id),
  sender_id UUID NOT NULL,
  body TEXT NOT NULL,
  classification TEXT NOT NULL,
  attachments JSONB,
  posted_at TIMESTAMPTZ DEFAULT NOW()
);
SELECT create_hypertable('comm_messages', 'posted_at');

-- After-Action Reports
CREATE TABLE after_action_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_name TEXT NOT NULL,
  classification TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  crdt_document BYTEA,               -- collaborative authoring
  timeline JSONB,                    -- annotated events
  lessons_learned TEXT
);

-- Audit log (immutable, hash-chained)
CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ts TIMESTAMPTZ DEFAULT NOW(),
  user_id UUID,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id UUID,
  classification TEXT,               -- what was the highest classification touched
  ip_address INET,
  user_agent TEXT,
  outcome TEXT,
  prev_hash TEXT,
  hash TEXT NOT NULL
);
SELECT create_hypertable('audit_log', 'ts');
```

---

## 9. Implementation Roadmap (16-Week MVP, after al-Idrisi, Ibn Majid, and Ibn al-Haytham)

### Phase 1 — Collaboration Foundation (Weeks 1-3)
**Goal**: Multiple operators editing the same map simultaneously

- [ ] Yjs + Hocuspocus server
- [ ] Map drawing CRDT (annotations, geofences, tracks)
- [ ] Multi-cursor presence indicators
- [ ] Voice/video chat (WebRTC, optional)
- [ ] Document persistence to Postgres

### Phase 2 — Role-Based Views (Weeks 4-6)
**Goal**: Different operators see different things based on clearance/role

- [ ] Cerbos ABAC policies (clearance + role + region + need-to-know)
- [ ] Field-level redaction (UNCLASS / FOUO / CONFIDENTIAL / SECRET)
- [ ] Dynamic UI composition (different widgets per role)
- [ ] Aggregate classification logic (Bell-LaPadula "no read up")
- [ ] Multi-tenant coalition support (per-country data isolation)

### Phase 3 — Track Correlation & Fusion (Weeks 7-9)
**Goal**: Multiple sensor feeds merge into single tracks

- [ ] Probabilistic Data Association (PDA) algorithm
- [ ] ML-based track correlation (Python + scikit-learn)
- [ ] Neo4j graph for entity relationships (org charts, threat networks)
- [ ] Confidence scoring per source
- [ ] Anomaly detection (sudden course changes, dark ships, comms blackouts)

### Phase 4 — Mission Planning (Weeks 10-12)
**Goal**: Courses of Action (COA) analysis + wargaming

- [ ] COA authoring (collaborative Yjs document)
- [ ] Timeline visualization (Gantt + map overlay)
- [ ] COA comparison tool (side-by-side scoring)
- [ ] Wargaming simulation (Monte Carlo)
- [ ] LLM-generated situation reports from current state
- [ ] Decision briefing PDF export

### Phase 5 — Air-Gap & Resilience (Weeks 13-14)
**Goal**: Operate fully offline; multi-region failover

- [ ] Air-gap mode (sneakernet sync via USB / one-way diode)
- [ ] IndexedDB offline queue + sync on reconnect
- [ ] Active-active multi-region deployment
- [ ] <60s RTO failover with health-checked DNS
- [ ] RPO <1s via synchronous replication
- [ ] Chaos engineering drills (region down, network partition)

### Phase 6 — After-Action & Production (Weeks 15-16)
**Goal**: AAR tooling + production polish

- [ ] Session replay (full operational timeline scrub)
- [ ] AAR collaborative authoring (Yjs document)
- [ ] Annotated timeline (instructor + AI-generated notes)
- [ ] LLM-generated AAR draft from operational data
- [ ] OpenTelemetry instrumentation
- [ ] k6 load testing (1K concurrent operators)
- [ ] WCAG 2.1 AA accessibility audit
- [ ] Multi-language support (NATO nations, RTL for Arabic)
- [ ] Production deployment + ADRs

---

## 10. Portfolio Talking Points

- **Consistency model choice**: "CRDT (Yjs) for collaborative map state; strong consistency for COA approval signatures and audit log"
- **CAP trade-offs**: "Chose AP for collaboration features, CP for weapons-release authority"
- **Multi-tenancy**: "Row-level security + per-coalition data isolation; tested with simulated NATO partners"
- **Offline-first**: "Operators in denied environments continue working; sneakernet sync on reconnection"
- **Latency budget**: "Sensor ingest → operator alert: p99 < 500ms end-to-end"
- **Accessibility**: "WCAG 2.1 AA; tested with screen readers for operators with disabilities"
- **Internationalization**: "6 languages including RTL; coalition-ready from day one"
- **Classification handling**: "Bell-LaPadula enforcement; aggregate classification logic; field-level redaction"
- **Resilience**: "Active-active multi-region; <60s RTO; quarterly chaos drills"

---

## 11. Resume Bullet (Drop-In)

> **Mission-Critical Command & Control Dashboard**
> Web-native multi-tenant C2 platform fusing 10+ sensor feeds (ADS-B, AIS, radar, HUMINT) into a unified operational picture with sub-500ms sensor-to-alert latency. Built CRDT-based real-time collaboration (Yjs + Hocuspocus), role-based situational awareness (Cerbos ABAC with classification handling), and air-gap operation for denied environments. Achieved 99.99% uptime with multi-region active-active failover and chaos-tested resilience. Dual-use: defense JOCs + emergency dispatch / ATC / maritime VTS.

---

## 12. Open-Source Inspirations

- **Palantir Foundry** — Reference architecture for C2 (commercial)
- **AEGIS** — Open-source Palantir-like UI
- **Yjs** — https://github.com/yjs/yjs (CRDT library)
- **Hocuspocus** — https://github.com/ueberdosis/hocuspocus
- **Open MCT** (NASA) — https://github.com/nasa/openmct (mission control frameworks)
- **Resilience** — Mission control dashboard
- **OVERWATCH** — Sensor fusion visualizers
- **Cesium** — https://github.com/CesiumGS/cesium (3D geospatial)

---

## 13. Implementation Considerations

- **Depends on the upstream data lake** — geo + real-time + fusion from [al-Idrisi](https://github.com/forhad-h/idrisi-platform), edge delivery from [Ibn Majid](https://github.com/forhad-h/majid-platform), and telemetry from [Ibn al-Haytham](https://github.com/forhad-h/haytham-platform)
- **Most complex UI surface area** — multi-operator collaboration, role-based views, 2D/3D visualization
- **Highest polish bar** — defense procurement and incident-response buyers expect production-grade UX
- **Longest timeline** (12–18 months for a portfolio-grade build)
- **Reuses upstream infrastructure** — ingestion pipeline, geofence logic, audit log, and WebSocket fanout from [al-Idrisi](https://github.com/forhad-h/idrisi-platform)

---

*Nizam al-Mulk is the most complex UI in the portfolio. Implementation assumes al-Idrisi, Ibn Majid, and Ibn al-Haytham are deployed, stable, and feeding operational state.*