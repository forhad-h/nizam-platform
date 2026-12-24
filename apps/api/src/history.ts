import { labelTrack } from "@nizam/core";
import { pruneDocumentSnapshots, pruneEvents, pruneTrackHistory, recordTracks, type Pool } from "@nizam/db";
import type { TrackPoller } from "@nizam/feeds";

/**
 * Records every poll of the air picture in the track store, labelled per the
 * classification guide, and drops reports (and map snapshots) older than `hours` once an hour.
 * Returns a function that stops both.
 */
export function startRecording(poller: TrackPoller, pool: Pool, hours: number, log: (msg: string) => void): () => void {
  let last = 0;
  const unsubscribe = poller.subscribe((snapshot) => {
    if (!snapshot || snapshot.fetchedAt === last) return;
    last = snapshot.fetchedAt;
    recordTracks(pool, snapshot.tracks.map((t) => labelTrack(t))).catch((err: unknown) =>
      log(`could not record tracks: ${err instanceof Error ? err.message : String(err)}`),
    );
  });
  // Map snapshots and raised alerts (Plan 16) are kept as long as the track history they replay with.
  const prune = () =>
    Promise.all([
      pruneTrackHistory(pool, Date.now() - hours * 3_600_000),
      pruneDocumentSnapshots(pool, Date.now() - hours * 3_600_000),
      pruneEvents(pool, Date.now() - hours * 3_600_000),
    ]).catch(
      (err: unknown) => log(`could not prune history: ${err instanceof Error ? err.message : String(err)}`),
    );
  void prune();
  const timer = setInterval(() => void prune(), 3_600_000);
  timer.unref();
  return () => {
    unsubscribe();
    clearInterval(timer);
  };
}
