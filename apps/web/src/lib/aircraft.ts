import { altitudeColorExpression } from "bayt-al-hikma/format";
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

/**
 * Colour by altitude (amber low, teal mid, blue high; grey on the ground or
 * unknown): the ramp every platform's map shares, from bayt-al-hikma/format.
 */
export const altitudeColor = altitudeColorExpression() as unknown as ExpressionSpecification;
