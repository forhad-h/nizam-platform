import { COMPARTMENTS, compartmentOf, OUTSIDE_REGION, REGIONS, regionOf, type Track } from "@nizam/core";
import { sliceKey, type TrackSlice } from "./authorizer";

/** Every slice of the picture: each known region (and "outside") for each compartment. */
export const ALL_TRACK_SLICES: readonly TrackSlice[] = [...REGIONS.map((r) => r.id), OUTSIDE_REGION].flatMap((region) =>
  COMPARTMENTS.map((compartment) => ({ region, compartment })),
);

export function sliceOf(track: Pick<Track, "lat" | "lon" | "source">): TrackSlice {
  return { region: regionOf(track.lat, track.lon), compartment: compartmentOf(track.source) };
}

/** The tracks in slices the operator may view. */
export function visibleTracks<T extends Pick<Track, "lat" | "lon" | "source">>(tracks: readonly T[], allowed: ReadonlySet<string>): T[] {
  return tracks.filter((t) => allowed.has(sliceKey(sliceOf(t))));
}
