"use client";

import { addProtocol } from "maplibre-gl";
import { FileSource, PMTiles, Protocol, type Header, type Source } from "pmtiles";
import { useCallback, useEffect, useState } from "react";
import { apiUrl } from "./config";
import { drawable } from "./tilePackages";

/**
 * Map tile packages (Plan 13). Two kinds: one the operator picks from the
 * device, kept in the browser (IndexedDB) so the detailed map is there next
 * time with no network until they remove it; and the site's own, listed by
 * the API and read from it a range at a time as the map needs tiles (a copy
 * can be kept on the device too). One is shown at a time, the last chosen.
 * A package is base map data, not room data, so signing out leaves it.
 */
export interface TilePackage {
  name: string;
  /** The key the map reads it under, as pmtiles://<key>. */
  key: string;
  header: Header;
  metadata: unknown;
  size: number;
  /** Where it comes from: this device, or the site (needs the network). */
  from: "device" | "site";
}

export interface SitePackage {
  name: string;
  size: number;
}

const DB = "nizam-tiles";
const STORE = "packages";
const ONLY = "current";
/** Which package was chosen last: "device", or "site:<name>". */
const CHOICE = "nizam-tiles-choice";

let protocol: Protocol | null = null;
function ensureProtocol(): Protocol {
  if (!protocol) {
    protocol = new Protocol();
    addProtocol("pmtiles", protocol.tile);
  }
  return protocol;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

const remember = (choice: string | null) => {
  try {
    if (choice) localStorage.setItem(CHOICE, choice);
    else localStorage.removeItem(CHOICE);
  } catch {
    // Storage off: the choice lasts for this page only.
  }
};
const remembered = () => {
  try {
    return localStorage.getItem(CHOICE);
  } catch {
    return null;
  }
};

/** Reads a site package from the API a range at a time, with the operator's current token. */
export class SiteSource implements Source {
  constructor(
    private readonly name: string,
    private readonly getAccessToken: () => Promise<string>,
    private readonly base = apiUrl(),
  ) {}
  getKey() {
    return `site-${this.name}`;
  }
  async getBytes(offset: number, length: number, signal?: AbortSignal) {
    const res = await fetch(`${this.base}/api/tiles/${encodeURIComponent(this.name)}`, {
      headers: { authorization: `Bearer ${await this.getAccessToken()}`, range: `bytes=${offset}-${offset + length - 1}` },
      signal,
    });
    if (!res.ok) throw new Error(`the site answered ${res.status} for ${this.name}`);
    return { data: await res.arrayBuffer(), etag: res.headers.get("etag") ?? undefined };
  }
}

/** Opens a package: reads its header and metadata and makes it readable by the map. */
export async function openPackage(source: Source, name: string, size: number, from: TilePackage["from"]): Promise<TilePackage> {
  const archive = new PMTiles(source);
  let header: Header;
  try {
    header = await archive.getHeader();
  } catch {
    throw new Error(`${name} isn't a PMTiles tile package.`);
  }
  if (!drawable(header.tileType)) throw new Error(`${name} holds tiles the map can't draw.`);
  const metadata = await archive.getMetadata().catch(() => ({}));
  ensureProtocol().add(archive);
  return { name, key: source.getKey(), header, metadata, size, from };
}

export function useTilePackage(getAccessToken: () => Promise<string>) {
  const [pkg, setPkg] = useState<TilePackage | null>(null);
  const [site, setSite] = useState<SitePackage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The site's packages, and the one chosen last time.
  useEffect(() => {
    let live = true;
    const choice = remembered();
    (async () => {
      const res = await fetch(`${apiUrl()}/api/tiles`, { headers: { authorization: `Bearer ${await getAccessToken()}` } }).catch(() => null);
      const listed = res?.ok ? (((await res.json()) as { packages?: SitePackage[] }).packages ?? []) : [];
      if (!live) return;
      setSite(listed);
      const chosenSite = choice?.startsWith("site:") ? listed.find((p) => `site:${p.name}` === choice) : undefined;
      if (chosenSite) {
        const opened = await openPackage(new SiteSource(chosenSite.name, getAccessToken), chosenSite.name, chosenSite.size, "site").catch(() => null);
        if (opened && live) return setPkg(opened);
      }
      // Otherwise (or offline) the one kept on this device.
      const file = await tx<File | undefined>("readonly", (s) => s.get(ONLY)).catch(() => undefined);
      if (!file || !live) return;
      const opened = await openPackage(new FileSource(file), file.name, file.size, "device").catch(() => null);
      if (opened && live) setPkg(opened);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [getAccessToken]);

  const run = useCallback(async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  /** A package picked from this device: shown and kept. */
  const load = useCallback(
    (file: File) =>
      run(async () => {
        const opened = await openPackage(new FileSource(file), file.name, file.size, "device");
        await tx("readwrite", (s) => s.put(file, ONLY));
        remember("device");
        setPkg(opened);
      }),
    [run],
  );

  /** One of the site's packages: shown from the site. */
  const useSitePackage = useCallback(
    (p: SitePackage) =>
      run(async () => {
        const opened = await openPackage(new SiteSource(p.name, getAccessToken), p.name, p.size, "site");
        remember(`site:${p.name}`);
        setPkg(opened);
      }),
    [run, getAccessToken],
  );

  /** The site package shown now, downloaded and kept on this device for use with no network. */
  const keepOnDevice = useCallback(
    () =>
      run(async () => {
        if (!pkg || pkg.from !== "site") return;
        const res = await fetch(`${apiUrl()}/api/tiles/${encodeURIComponent(pkg.name)}`, { headers: { authorization: `Bearer ${await getAccessToken()}` } });
        if (!res.ok) throw new Error(`The site answered ${res.status}; nothing was kept.`);
        const file = new File([await res.blob()], pkg.name, { type: "application/octet-stream" });
        const opened = await openPackage(new FileSource(file), file.name, file.size, "device");
        await tx("readwrite", (s) => s.put(file, ONLY));
        remember("device");
        setPkg(opened);
      }),
    [run, pkg, getAccessToken],
  );

  const remove = useCallback(async () => {
    if (pkg?.from !== "site") await tx("readwrite", (s) => s.delete(ONLY)).catch(() => undefined);
    remember(null);
    setPkg(null);
  }, [pkg]);

  return { pkg, site, error, busy, load, useSitePackage, keepOnDevice, remove };
}
