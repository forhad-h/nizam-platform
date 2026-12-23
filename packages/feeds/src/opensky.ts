import type { BBox, Track, TrackSnapshot } from "@nizam/core";
import { toOpenSkyBox } from "bayt-al-hikma/geo";
import {
  OpenSkyClient,
  OpenSkyError,
  OpenSkyRateLimitedError,
  parseStates,
  parseStatesResponse,
  type FetchFn,
  type StateVector,
  type StatesResponse,
} from "bayt-al-hikma/opensky";
import { RateLimitedError, UpstreamError, type TrackSource } from "./source";

/** One OpenSky state vector as a Nizam track. */
export function trackFromState(s: StateVector): Track {
  return {
    id: s.icao24,
    source: "opensky",
    // OpenSky pads callsigns to eight characters.
    callsign: s.callsign?.trim() || null,
    country: s.origin_country,
    lon: s.longitude!,
    lat: s.latitude!,
    // Barometric if known, else geometric.
    altitudeM: s.baro_altitude ?? s.geo_altitude,
    velocityMps: s.velocity,
    headingDeg: s.true_track,
    verticalRateMps: s.vertical_rate,
    onGround: s.on_ground,
    lastContact: s.last_contact,
  };
}

/** Tracks from a `/states/all` body, without rows that have no position. Throws on a malformed body. */
export function parseOpenSkyStates(body: unknown): Track[] {
  return parseStates(parseStatesResponse(body)).states.map(trackFromState);
}

export interface OpenSkyOptions {
  /** OAuth2 client credentials from an OpenSky account. Anonymous access works with tighter limits. */
  clientId?: string;
  clientSecret?: string;
  apiUrl?: string;
  tokenUrl?: string;
  fetch?: FetchFn;
  now?: () => number;
}

/**
 * ADS-B aircraft from OpenSky, as a TrackSource. The client itself (OAuth2
 * tokens, the bounded query, rate-limit headers) is the one every platform
 * shares, from bayt-al-hikma/opensky; this adapter maps its answers to
 * Nizam's tracks and the poller's errors.
 */
export class OpenSkySource implements TrackSource {
  readonly id = "opensky";
  private readonly client: OpenSkyClient;
  private readonly now: () => number;

  constructor(opts: OpenSkyOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.client = new OpenSkyClient({
      ...(opts.apiUrl ? { apiUrl: opts.apiUrl } : {}),
      ...(opts.tokenUrl ? { tokenUrl: opts.tokenUrl } : {}),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      now: this.now,
      credentials: opts.clientId && opts.clientSecret ? { clientId: opts.clientId, clientSecret: opts.clientSecret } : null,
      userAgent: "nizam-platform (api)",
    });
  }

  get authenticated(): boolean {
    return this.client.auth === "oauth2";
  }

  statesUrl(bbox: BBox): string {
    return this.client.statesUrl(toOpenSkyBox(bbox));
  }

  async fetch(bbox: BBox, signal?: AbortSignal): Promise<TrackSnapshot> {
    let response: StatesResponse;
    try {
      response = await this.client.fetchStatesOrThrow(toOpenSkyBox(bbox), signal ? { signal } : {});
    } catch (err) {
      if (err instanceof OpenSkyRateLimitedError) {
        throw new RateLimitedError(err.retryAfterSeconds && err.retryAfterSeconds > 0 ? err.retryAfterSeconds * 1000 : 60_000);
      }
      if (err instanceof OpenSkyError && err.status !== undefined) throw new UpstreamError(err.status, err.message);
      throw err;
    }
    return { source: this.id, fetchedAt: this.now(), tracks: parseStates(response).states.map(trackFromState) };
  }
}
