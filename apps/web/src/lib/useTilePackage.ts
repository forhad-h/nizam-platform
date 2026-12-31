"use client";

import { addProtocol } from "maplibre-gl";
import { FileSource, PMTiles, Protocol, type Header } from "pmtiles";
import { useCallback, useEffect, useState } from "react";
import { drawable } from "./tilePackages";

/**
 * The map tile package kept on this device (Plan 13). The operator picks a
 * .pmtiles file; it is kept in the browser (IndexedDB), so the detailed map
 * is there next time with no network, until they remove it. A package is
 * base map data, not room data, so signing out leaves it.
 */
export interface TilePackage {
  name: string;
  /** The key the map reads it under, as pmtiles://<key>. */
  key: string;
  header: Header;
  metadata: unknown;
  size: number;
}

const DB = "nizam-tiles";
const STORE = "packages";
const ONLY = "current";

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

/** Opens a package file: reads its header and metadata and makes it readable by the map. */
export async function openPackage(file: File): Promise<TilePackage> {
  const archive = new PMTiles(new FileSource(file));
  let header: Header;
  try {
    header = await archive.getHeader();
  } catch {
    throw new Error(`${file.name} isn't a PMTiles tile package.`);
  }
  if (!drawable(header.tileType)) throw new Error(`${file.name} holds tiles the map can't draw.`);
  const metadata = await archive.getMetadata().catch(() => ({}));
  ensureProtocol().add(archive);
  return { name: file.name, key: archive.source.getKey(), header, metadata, size: file.size };
}

export function useTilePackage() {
  const [pkg, setPkg] = useState<TilePackage | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The package kept from last time, if any.
  useEffect(() => {
    let live = true;
    tx<File | undefined>("readonly", (s) => s.get(ONLY))
      .then(async (file) => {
        if (!file || !live) return;
        const opened = await openPackage(file);
        if (live) setPkg(opened);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(async (file: File) => {
    setError(null);
    try {
      const opened = await openPackage(file);
      await tx("readwrite", (s) => s.put(file, ONLY));
      setPkg(opened);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const remove = useCallback(async () => {
    await tx("readwrite", (s) => s.delete(ONLY)).catch(() => undefined);
    setPkg(null);
  }, []);

  return { pkg, error, load, remove };
}
