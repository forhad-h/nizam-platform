import { labelTrack, roomOfDocument, type Alert, type Track } from "@nizam/core";
import type { StoredGeofence } from "@nizam/db";
import { coveringFor, GeofenceIndex } from "bayt-al-hikma/geofence";

/** An alert before it's filtered for an operator: the full labelled track. */
export type RawAlert = Alert;

export interface AlertSource {
  /** The latest alerts, oldest first. */
  recent(): readonly RawAlert[];
  subscribe(listener: (alert: RawAlert) => void): () => void;
}

/**
 * Raises an alert when a track enters a geofence (Plan 08). Geofences are
 * drawn on the maps and read from their PostGIS projection; which geofences
 * hold a position is asked of the index every platform shares
 * (bayt-al-hikma/geofence). One alert per entry: a track that stays inside
 * raises nothing more until it has left.
 */
export class GeofenceWatcher implements AlertSource {
  private index = new GeofenceIndex([]);
  private fences = new Map<string, StoredGeofence>();
  private version = "";
  /** "<track>|<fence>" pairs inside at the last evaluation. */
  private inside = new Set<string>();
  private readonly alerts: RawAlert[] = [];
  private readonly listeners = new Set<(alert: RawAlert) => void>();
  private seq = 0;

  constructor(private readonly keep = 200) {}

  recent(): readonly RawAlert[] {
    return this.alerts;
  }

  subscribe(listener: (alert: RawAlert) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Swaps in the current geofences; rebuilds the index only when they changed. */
  setGeofences(fences: readonly StoredGeofence[]): void {
    const version = fences.map((f) => `${f.document}/${f.id}@${f.updatedAt}`).sort().join(",");
    if (version === this.version) return;
    this.version = version;
    this.fences = new Map(fences.map((f) => [`${f.document}/${f.id}`, f]));
    this.index = new GeofenceIndex(
      fences.flatMap((f) => {
        try {
          return [{ id: `${f.document}/${f.id}`, polygon: f.polygon, covering: coveringFor(f.polygon) }];
        } catch {
          return []; // A polygon the index can't cover (degenerate) raises nothing.
        }
      }),
    );
  }

  /** Checks one poll's tracks; raises alerts for new entries. */
  evaluate(tracks: readonly Track[], now = Date.now()): RawAlert[] {
    const next = new Set<string>();
    const raised: RawAlert[] = [];
    for (const raw of tracks) {
      const track = labelTrack(raw);
      for (const key of this.index.containing({ lat: track.lat, lon: track.lon })) {
        const pair = `${track.source}:${track.id}|${key}`;
        next.add(pair);
        if (this.inside.has(pair)) continue;
        const f = this.fences.get(key)!;
        raised.push({
          id: `a${now.toString(36)}-${(this.seq++).toString(36)}`,
          time: now,
          severity: f.severity,
          geofence: { document: f.document, room: roomOfDocument(f.document), id: f.id, label: f.label, classification: f.classification },
          track,
          classification: f.classification,
        });
      }
    }
    this.inside = next;
    for (const alert of raised) {
      this.alerts.push(alert);
      for (const l of this.listeners) l(alert);
    }
    if (this.alerts.length > this.keep) this.alerts.splice(0, this.alerts.length - this.keep);
    return raised;
  }
}
