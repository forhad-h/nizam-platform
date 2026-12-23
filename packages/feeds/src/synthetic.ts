import type { BBox, Track, TrackSnapshot } from "@nizam/core";
import { bboxCenter } from "bayt-al-hikma/geo";
import type { TrackSource } from "./source";

/** Small deterministic PRNG so synthetic traffic is the same on every machine. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Orbit {
  id: string;
  callsign: string;
  radiusFrac: number;
  speedMps: number;
  phase: number;
  clockwise: boolean;
  altitudeM: number;
  /** Marked SECRET by the source (a sensitive mission), as an upstream system would. */
  secret: boolean;
}

/**
 * Synthetic aircraft flying circular orbits inside the bbox. Used for offline
 * and air-gapped development, demos and tests; no network needed.
 *
 * Every fourth aircraft comes marked SECRET, so the picture exercises "no
 * read up"; the classification guide (@nizam/core) adds the field labels.
 */
export class SyntheticSource implements TrackSource {
  readonly id = "synthetic";
  private readonly orbits: Orbit[];

  constructor(
    count = 24,
    seed = 7,
    private readonly now: () => number = Date.now,
    /**
     * Plan 10's anomalies, for demos and tests: the second aircraft turns
     * back every minute, and the third goes dark for 45 s every 135 s.
     */
    private readonly options: { anomalies?: boolean } = {},
  ) {
    const rand = mulberry32(seed);
    this.orbits = Array.from({ length: count }, (_, i) => ({
      id: `syn${(0x100000 + i).toString(16).slice(1)}`,
      callsign: `SYN${String(100 + i)}`,
      radiusFrac: 0.15 + rand() * 0.3,
      speedMps: Math.round(120 + rand() * 130),
      phase: rand() * Math.PI * 2,
      clockwise: rand() > 0.5,
      altitudeM: Math.round(1000 + rand() * 11000),
      secret: i % 4 === 3,
    }));
  }

  async fetch(bbox: BBox): Promise<TrackSnapshot> {
    const nowMs = this.now();
    const t = nowMs / 1000;
    const { lon: cLon, lat: cLat } = bboxCenter(bbox);
    const halfLon = (bbox.maxLon - bbox.minLon) / 2;
    const halfLat = (bbox.maxLat - bbox.minLat) / 2;

    const anomalies = this.options.anomalies === true;
    const orbits = anomalies && Math.floor(t / 45) % 3 === 2 ? this.orbits.filter((_, i) => i !== 2) : this.orbits;
    const tracks: Track[] = orbits.map((o) => {
      // Orbit period from a realistic airspeed and the orbit's size.
      const circumferenceM = 2 * Math.PI * o.radiusFrac * 2 * halfLat * 111_320;
      const periodS = circumferenceM / o.speedMps;
      let dir = o.clockwise ? -1 : 1;
      let tOrbit = t;
      if (anomalies && o === this.orbits[1]) {
        // Back and forth along the orbit, turning round every 60 s.
        const u = t % 120;
        tOrbit = t - u + (u < 60 ? u : 120 - u);
        if (u >= 60) dir = -dir;
      }
      const angle = o.phase + (o.clockwise ? -1 : 1) * ((2 * Math.PI * tOrbit) / periodS);
      const lon = cLon + Math.cos(angle) * o.radiusFrac * 2 * halfLon;
      const lat = cLat + Math.sin(angle) * o.radiusFrac * 2 * halfLat;
      // Tangent direction of the orbit, converted to a compass bearing.
      const dx = -Math.sin(angle) * dir;
      const dy = Math.cos(angle) * dir;
      const heading = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      return {
        id: o.id,
        source: this.id,
        callsign: o.callsign,
        country: null,
        lon,
        lat,
        altitudeM: o.altitudeM,
        velocityMps: o.speedMps,
        headingDeg: Math.round(heading),
        verticalRateMps: 0,
        onGround: false,
        lastContact: Math.floor(t),
        ...(o.secret ? { classification: "SECRET" as const } : {}),
      };
    });
    return { source: this.id, fetchedAt: nowMs, tracks };
  }
}

/**
 * Exercise radar: noisy plots of the synthetic aircraft, without identity
 * (no callsign, a new plot id each sweep), plus a little clutter. Fusion
 * (Plan 09) has to work out which plot is which aircraft.
 */
export class SyntheticRadarSource implements TrackSource {
  readonly id = "synthetic-radar";
  private sweep = 0;

  constructor(
    private readonly aircraft: SyntheticSource,
    private readonly noiseM = 400,
    private readonly clutter = 2,
    private readonly now: () => number = Date.now,
  ) {}

  async fetch(bbox: BBox): Promise<TrackSnapshot> {
    const truth = await this.aircraft.fetch(bbox);
    const rand = mulberry32(++this.sweep);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    const plot = (i: number, lat: number, lon: number, t: number): Track => ({
      id: `s${this.sweep}p${i}`,
      source: this.id,
      callsign: null,
      country: null,
      lon,
      lat,
      altitudeM: null,
      velocityMps: null,
      headingDeg: null,
      verticalRateMps: null,
      onGround: false,
      lastContact: t,
    });
    const mPerDegLat = 111_320;
    const tracks = truth.tracks.map((a, i) =>
      plot(i, a.lat + (gauss() * this.noiseM) / mPerDegLat, a.lon + (gauss() * this.noiseM) / (mPerDegLat * Math.cos((a.lat * Math.PI) / 180)), a.lastContact),
    );
    for (let c = 0; c < this.clutter; c++) {
      tracks.push(plot(1000 + c, bbox.minLat + rand() * (bbox.maxLat - bbox.minLat), bbox.minLon + rand() * (bbox.maxLon - bbox.minLon), Math.floor(this.now() / 1000)));
    }
    return { source: this.id, fetchedAt: this.now(), tracks };
  }
}
