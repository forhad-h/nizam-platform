# 0002. Shared code lives in bayt-al-hikma

Status: Accepted (Plan 05 onward)

## Context
Five platforms (al-Idrisi, Ibn Majid, Nizam, Ibn al-Haytham, Ibn Sina) need the same pieces: feed clients, geometry, classification codes, token checks, audit chains, telemetry. Copies drift.

## Decision
General-purpose code lives in [bayt-al-hikma](https://github.com/forhad-h/bayt-al-hikma), pinned by every package to one release tarball. Nizam keeps only what is its own (clearance, regions and need-to-know on top of the shared token check; its rooms and layers). A new general-purpose module goes into bayt-al-hikma first. Several shared modules began as Nizam code (the token check, browser sign-in).

## Consequences
- Fixes land once and reach every platform with a version bump.
- Nizam can't change the shared package itself; pieces that would fit there (bundle signing, a Fastify span hook, the seeded wargame generator) are noted until it can.
- Every package moves to a new release together, so one bump touches several `package.json` files.
