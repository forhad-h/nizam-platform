import { compartmentOf, dominates, highest, isLevel, labelTrack, LEVELS, OUTSIDE_REGION, PICTURE_COMPARTMENTS, redactTrack, REGIONS, regionOf, sourceLevel, type Level, type Quake, type Track } from "@nizam/core";
import { sliceKey, type TrackSlice } from "./authorizer";

/** Every slice of the picture: each known region (and "outside") for each compartment and the open part. */
export const ALL_TRACK_SLICES: readonly TrackSlice[] = [...REGIONS.map((r) => r.id), OUTSIDE_REGION].flatMap((region) =>
  PICTURE_COMPARTMENTS.map((compartment) => ({ region, compartment })),
);

/** Every slice at every security label: what the API asks the policies about for one operator (Plan 06). */
export const ALL_LABELLED_TRACK_SLICES: readonly TrackSlice[] = ALL_TRACK_SLICES.flatMap((slice) =>
  LEVELS.map((classification) => ({ ...slice, classification })),
);

export function sliceOf(track: Pick<Track, "lat" | "lon" | "source">): TrackSlice {
  return { region: regionOf(track.lat, track.lon), compartment: compartmentOf(track.source) };
}

/**
 * What one operator may see of the live picture, from the labelled slices the
 * policies allow them (sliceKey()s of ALL_LABELLED_TRACK_SLICES).
 */
export class TrackView {
  constructor(private readonly allowed: ReadonlySet<string>) {}

  /** Whether they may read things labelled `level` in this slice. */
  mayRead(slice: TrackSlice, level: Level): boolean {
    return this.allowed.has(sliceKey({ region: slice.region, compartment: slice.compartment, classification: level }));
  }

  /**
   * The same view no higher than `cap`: what someone cleared only to `cap`
   * would see of it. For text written where readers may be cleared no
   * higher, such as notes in a room's own document.
   */
  capped(cap: Level): TrackView {
    return new TrackView(
      new Set(
        [...this.allowed].filter((key) => {
          const level = key.split(":")[2];
          return level === undefined || (isLevel(level) && dominates(cap, level));
        }),
      ),
    );
  }

  /** The slices ("region:compartment") where they may see anything at all. */
  get scope(): string[] {
    return ALL_TRACK_SLICES.filter((s) => LEVELS.some((l) => this.mayRead(s, l))).map(sliceKey);
  }

  /**
   * The tracks as this operator may receive them: labelled per the
   * classification guide, without tracks in slices or at labels they may not
   * read, and with fields above their clearance withheld.
   */
  tracks(tracks: readonly Track[]): Track[] {
    const out: Track[] = [];
    for (const track of tracks) {
      const slice = sliceOf(track);
      const visible = redactTrack(labelTrack(track), (level) => this.mayRead(slice, level));
      if (visible) out.push(visible);
    }
    return out;
  }

  /** The earthquakes this operator may see: in regions they cover, at labels they may read. */
  quakes(quakes: readonly Quake[]): Quake[] {
    return quakes.flatMap((q) => {
      const classification = highest(q.classification, sourceLevel(q.source));
      return this.mayRead(sliceOf(q), classification) ? [{ ...q, classification }] : [];
    });
  }
}

/** The aggregate classification of some tracks as sent: the highest label among them. */
export function aggregateOf(tracks: readonly Pick<Track, "classification">[]): Level {
  return highest(...tracks.map((t) => t.classification));
}
