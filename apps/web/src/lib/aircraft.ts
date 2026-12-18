import type { ExpressionSpecification } from "maplibre-gl";

/**
 * An aircraft arrow, drawn once on a canvas and registered as an SDF image so
 * the map can tint it by altitude and rotate it by heading.
 */
export function aircraftIcon(size = 48): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const s = size / 48;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  // Pointing north; MapLibre rotates it by the track's heading.
  ctx.moveTo(24 * s, 4 * s);
  ctx.lineTo(38 * s, 42 * s);
  ctx.lineTo(24 * s, 34 * s);
  ctx.lineTo(10 * s, 42 * s);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

/** Colour by altitude: amber low, teal mid, blue high; grey on the ground or unknown. */
export const altitudeColor: ExpressionSpecification = [
  "case",
  ["any", ["get", "onGround"], ["<", ["get", "altitudeM"], 0]],
  "#8d99ae",
  [
    "interpolate",
    ["linear"],
    ["get", "altitudeM"],
    0,
    "#ffd166",
    3000,
    "#06d6a0",
    9000,
    "#4cc9f0",
    12000,
    "#b388ff",
  ],
];

export function formatAltitude(m: number | null): string {
  if (m === null || m < 0) return "n/a";
  return `${Math.round(m * 3.28084).toLocaleString()} ft`;
}

export function formatSpeed(mps: number | null): string {
  if (mps === null || mps < 0) return "n/a";
  return `${Math.round(mps * 1.94384)} kt`;
}
