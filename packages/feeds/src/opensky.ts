import type { BBox, Track, TrackSnapshot } from "@nizam/core";
import { RateLimitedError, UpstreamError, type FetchLike, type TrackSource } from "./source";

export const OPENSKY_API_URL = "https://opensky-network.org/api";
export const OPENSKY_TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";

/** One row of /states/all, see https://openskynetwork.github.io/opensky-api/rest.html */
type StateVector = [
  icao24: string,
  callsign: string | null,
  originCountry: string | null,
  timePosition: number | null,
  lastContact: number,
  longitude: number | null,
  latitude: number | null,
  baroAltitude: number | null,
  onGround: boolean,
  velocity: number | null,
  trueTrack: number | null,
  verticalRate: number | null,
  sensors: number[] | null,
  geoAltitude: number | null,
  squawk: string | null,
  spi: boolean,
  positionSource: number,
  category?: number,
];

export interface OpenSkyStatesResponse {
  time: number;
  states: StateVector[] | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Converts OpenSky state vectors to Tracks, dropping rows without a position. */
export function parseOpenSkyStates(body: unknown): Track[] {
  if (typeof body !== "object" || body === null) throw new Error("OpenSky: response is not an object");
  const states = (body as { states?: unknown }).states;
  if (states === null || states === undefined) return [];
  if (!Array.isArray(states)) throw new Error("OpenSky: states is not an array");

  const tracks: Track[] = [];
  for (const row of states) {
    if (!Array.isArray(row) || typeof row[0] !== "string") continue;
    const lon = num(row[5]);
    const lat = num(row[6]);
    if (lon === null || lat === null) continue;
    const callsign = typeof row[1] === "string" ? row[1].trim() : "";
    tracks.push({
      id: row[0],
      source: "opensky",
      callsign: callsign.length > 0 ? callsign : null,
      country: typeof row[2] === "string" ? row[2] : null,
      lon,
      lat,
      altitudeM: num(row[7]) ?? num(row[13]),
      velocityMps: num(row[9]),
      headingDeg: num(row[10]),
      verticalRateMps: num(row[11]),
      onGround: row[8] === true,
      lastContact: num(row[4]) ?? 0,
    });
  }
  return tracks;
}

export interface OpenSkyOptions {
  /** OAuth2 client credentials from an OpenSky account. Anonymous access works with tighter limits. */
  clientId?: string;
  clientSecret?: string;
  apiUrl?: string;
  tokenUrl?: string;
  fetch?: FetchLike;
  now?: () => number;
}

export class OpenSkySource implements TrackSource {
  readonly id = "opensky";
  private token: { value: string; expiresAt: number } | null = null;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(private readonly opts: OpenSkyOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = opts.now ?? Date.now;
  }

  get authenticated(): boolean {
    return Boolean(this.opts.clientId && this.opts.clientSecret);
  }

  static statesUrl(bbox: BBox, apiUrl = OPENSKY_API_URL): string {
    const q = new URLSearchParams({
      lamin: String(bbox.minLat),
      lomin: String(bbox.minLon),
      lamax: String(bbox.maxLat),
      lomax: String(bbox.maxLon),
    });
    return `${apiUrl}/states/all?${q.toString()}`;
  }

  private async bearerToken(signal?: AbortSignal): Promise<string | null> {
    if (!this.authenticated) return null;
    if (this.token && this.token.expiresAt - 60_000 > this.now()) return this.token.value;

    const res = await this.fetchImpl(this.opts.tokenUrl ?? OPENSKY_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.opts.clientId!,
        client_secret: this.opts.clientSecret!,
      }).toString(),
      signal,
    });
    if (!res.ok) throw new UpstreamError(res.status, `OpenSky token request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error("OpenSky token response had no access_token");
    this.token = { value: body.access_token, expiresAt: this.now() + (body.expires_in ?? 1800) * 1000 };
    return this.token.value;
  }

  async fetch(bbox: BBox, signal?: AbortSignal): Promise<TrackSnapshot> {
    const token = await this.bearerToken(signal);
    const headers: Record<string, string> = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;

    const res = await this.fetchImpl(OpenSkySource.statesUrl(bbox, this.opts.apiUrl), { headers, signal });
    if (res.status === 429) {
      const retry = Number(res.headers.get("x-rate-limit-retry-after-seconds"));
      throw new RateLimitedError(Number.isFinite(retry) && retry > 0 ? retry * 1000 : 60_000);
    }
    if (res.status === 401 && token) this.token = null;
    if (!res.ok) throw new UpstreamError(res.status, `OpenSky states request failed: HTTP ${res.status}`);

    return { source: this.id, fetchedAt: this.now(), tracks: parseOpenSkyStates(await res.json()) };
  }
}
