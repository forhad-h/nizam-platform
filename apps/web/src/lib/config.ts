/**
 * Endpoints the browser talks to. NEXT_PUBLIC_* values are baked in at build
 * time; without them we assume the services run on the same host as the page,
 * which is what `pnpm dev` does.
 */
function host(): string {
  return typeof window === "undefined" ? "localhost" : window.location.hostname;
}

export function collabUrl(): string {
  return process.env.NEXT_PUBLIC_COLLAB_URL || `ws://${host()}:1234`;
}

export function apiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL || `http://${host()}:4000`;
}

/** Keycloak realm that signs operators in (docker compose runs it on :8080). */
export function oidcIssuer(): string {
  return process.env.NEXT_PUBLIC_OIDC_ISSUER || `http://${host()}:8080/realms/nizam`;
}

export function oidcClientId(): string {
  return process.env.NEXT_PUBLIC_OIDC_CLIENT_ID || "nizam-web";
}

/**
 * Basemap style: a MapLibre style URL, or "offline" for the built-in style
 * that needs no network (air-gapped use). OpenFreeMap is free and keyless.
 */
export const OFFLINE_STYLE = "offline";
export function mapStyle(): string {
  return process.env.NEXT_PUBLIC_MAP_STYLE || "https://tiles.openfreemap.org/styles/liberty";
}

export const WORKER_URL = "/vendor/maplibre-gl-worker.mjs";

/** Shown until the API reports its region. Taiwan Strait, as in the spec. */
export const DEFAULT_BOUNDS: [[number, number], [number, number]] = [
  [119, 22],
  [122, 26],
];
