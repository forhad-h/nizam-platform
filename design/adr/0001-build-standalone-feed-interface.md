# 0001. Build standalone, behind one feed interface

Status: Accepted (Plan 02)

## Context
The README assumes al-Idrisi (ingestion), Ibn Majid (edge) and Ibn al-Haytham (telemetry) already run and feed Nizam. When Nizam started, none of them published tracks yet.

## Decision
Nizam reads public feeds itself (OpenSky, USGS) through one small interface, `TrackSource` in `packages/feeds`. Fusion (Plan 09) and practice feeds sit behind the same interface. When al-Idrisi publishes tracks, an `IdrisiSource` replaces the direct adapters (Plan 07).

## Consequences
- Nizam is usable on its own, offline with synthetic feeds, and testable in CI.
- The switch to al-Idrisi touches one adapter, not the poller, the API or the UI.
- Until then Nizam spends its own OpenSky quota, and Plan 07 waits on a shared reader for al-Idrisi's stream in bayt-al-hikma.
