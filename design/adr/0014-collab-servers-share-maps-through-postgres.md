# 0014. Collab servers share maps through Postgres, not Redis

Status: Accepted (Plan 18); changes the README's Redis for scaling the collab server

## Context
One collab server holds each open map in memory. To run several behind one address (for load or to survive losing one), a change made on one server has to reach operators connected to the others, with their cursors. Hocuspocus offers a Redis extension for this, and the README planned Redis. Nizam already runs Postgres, which every collab server uses to store maps, and Postgres has LISTEN/NOTIFY.

## Decision
With `NIZAM_COLLAB_RELAY=postgres`, each collab server stores every change its operators make, after its own checks, in `collab_relay` and announces it with NOTIFY; the other servers apply it to the same map if they have it open. A server that opens a map first replays the recent changes, so a change stored on no server yet is not missed. Presence goes on the channel unstored. Changes are kept ten minutes, longer than a store is ever delayed. If the listening connection breaks, the server listens again and catches up from the last change it saw; `/health/ready` reports the relay while it isn't listening.

## Consequences
- No new service to run, secure or back up for the collab tier; it fails when Postgres fails, which already stops maps from being stored.
- Each change is one more row and one NOTIFY: fine for operator edits, not for thousands of changes a second. Redis (or NATS, with Plan 07's event backbone) stays the way up if that is ever needed; the relay is one extension and can be swapped.
- Off by default, so a single server pays nothing. Across regions each region runs its own Postgres, so maps across regions still need a replicated database or a cross-region relay (not done).
