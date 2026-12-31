# Failure drills

Plan 18. What operators get when a service Nizam depends on goes down, and
how to check it again. Run the drills on a local stack, never a real
deployment: they stop and start the Docker services.

```sh
pnpm services:up                       # Postgres, Cerbos, Keycloak
pnpm --filter @nizam/collab start      # the shared map server
TRACK_SOURCE=synthetic pnpm --filter @nizam/api start
pnpm drill                             # all drills, or e.g. `pnpm drill db`
```

`infra/drills/drill.mjs` signs in as the practice operator amira the way the
browser does, takes each service down in turn, records what the API and the
map server answer, brings it back, and checks everything recovers and the
audit log's hash chain still verifies. It exits non-zero if anything doesn't
recover.

## What happens

| Down | API | Shared map | Comes back |
| --- | --- | --- | --- |
| **Postgres** | Live aircraft, rooms and alerts carry on. Saved plans, replay, history and the audit log answer 503 "database unavailable". `/health/ready` says `database: down`. Audit entries wait in memory (up to 10,000) and are written, in order, once Postgres is back. | Maps already open carry on in memory and are saved once Postgres is back. A map not yet open is refused with "Map storage unavailable" rather than opened empty, which would then be saved over the real one. The browser keeps its own copy and tries again. | By itself, within seconds. |
| **Cerbos** (access rules) | Everything that needs an access decision answers 503 "authorization service unavailable": fails closed, nothing protected is shown. | New connections are refused with "Access checks unavailable". An open session whose token is renewed during the outage is closed with the same reason (fails closed). | By itself. |
| **Keycloak** (sign-in) | Carries on: tokens are checked against Keycloak's signing keys, which the services keep. New sign-ins and token renewals wait. A session whose token expires during the outage ends at the sign-in screen. | Same as the API. | By itself; operators whose session ended sign in again. |
| **Map server** | Not affected. | Browsers show "Offline", keep working on the copy kept on the device and send their edits when it is back (Plan 13, covered by the browser tests). | By itself. |
| **A feed** (OpenSky, USGS, fusion service) | The last picture stays on screen with its age; the feed's status says it is down or rate limited; the poller backs off and honours the upstream's retry-after (covered by the feed tests). | Not affected. | By itself. |

Each service has two health checks: `/health` (the process answers, for
restarts) and `/health/ready` (what it needs answers too, for load balancers),
on the API (port 4000) and the map server (port 1234).

## Found and fixed by the first drill (Dec 31, 2026)

- **The API crashed when Postgres restarted.** An idle database connection
  broke and nothing listened for that error, which ended the process. The pool
  now logs it and reconnects on the next query; a test kills a connection to
  check.
- **Database outages answered 500**, and services started before Postgres
  exited. Now 503 "database unavailable", and the services wait for Postgres
  at start (up to a minute).
- **A map couldn't be opened during a Postgres outage, and the browser was told
  "permission-denied"**, which reads as an access problem. Now "Map storage
  unavailable".
- **Browsers were sent internal error text** when Cerbos was down, and a
  renewal during the outage said access was "withdrawn". Now "Access checks
  unavailable"; the detail stays in the logs and the audit log.
- The web app now names what is down ("The database is unavailable, so saved
  plans, history and the audit log can't be read until it comes back.") in
  place of "The API answered 503."

## Not drilled yet

Losing the network between regions, a full disk, a slow (not stopped)
database, and running several API or map servers behind a load balancer: these
need the deployment charts and a cluster (see the Plan 18 roadmap entry).
