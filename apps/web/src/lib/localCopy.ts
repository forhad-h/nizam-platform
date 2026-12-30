"use client";

import { IndexeddbPersistence } from "y-indexeddb";
import type * as Y from "yjs";

/**
 * Offline-first (Plan 13): each map document the operator opens is also kept
 * in the browser (IndexedDB), so the map opens from this device's copy before
 * the server answers, keeps working while the connection is down, and edits
 * made meanwhile are sent when it comes back (Yjs merges them as usual; the
 * collab server still checks each change and puts back what isn't allowed).
 *
 * Copies are per operator and document. They hold what the operator was
 * allowed to see, so signing out removes every copy on the device, and a
 * classified layer the operator may no longer open is removed when the
 * access check leaves it out.
 */
const PREFIX = "nizam-map:";
const REGISTRY = "nizam-map-copies";

export const localCopyName = (sub: string, document: string) => `${PREFIX}${sub}:${document}`;

function registry(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(REGISTRY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function setRegistry(names: string[]) {
  try {
    localStorage.setItem(REGISTRY, JSON.stringify([...new Set(names)]));
  } catch {
    // Storage full or blocked: the copies still work, they just can't be listed for clearing.
  }
}

export interface LocalCopy {
  /** Resolves once this device's copy has been loaded into the document. */
  loaded: Promise<void>;
  destroy: () => void;
}

/** Keeps `doc` in this browser under `name`, loading what was kept before. */
export function keepLocally(name: string, doc: Y.Doc): LocalCopy {
  if (typeof indexedDB === "undefined") return { loaded: Promise.resolve(), destroy: () => {} };
  setRegistry([...registry(), name]);
  const persistence = new IndexeddbPersistence(name, doc);
  return {
    loaded: persistence.whenSynced.then(() => undefined),
    destroy: () => void persistence.destroy(),
  };
}

/** Whether a document change came from loading this device's copy (not from the operator). */
export const fromLocalCopy = (origin: unknown) => origin instanceof IndexeddbPersistence;

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

/**
 * Small things the app keeps beside the maps so it can start with no network
 * (Plan 13): who was signed in on this tab (name and account, never tokens),
 * and each room's last access answer. Same lifetime as the map copies.
 */
const KEPT = "nizam-kept:";

export function keepValue(key: string, value: unknown): void {
  try {
    localStorage.setItem(KEPT + key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the app just won't have it offline.
  }
}

export function keptValue(key: string): unknown {
  try {
    const raw = localStorage.getItem(KEPT + key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

function forgetKeptValues() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(KEPT)) localStorage.removeItem(k);
  } catch {
    // Nothing to clear.
  }
}

/** Removes copies whose names start with `prefix` (all of them by default), except those in `keep`. */
export async function forgetLocalCopies(prefix = PREFIX, keep: ReadonlySet<string> = new Set()): Promise<void> {
  if (prefix === PREFIX && keep.size === 0) forgetKeptValues();
  if (typeof indexedDB === "undefined") return;
  const listed = new Set(registry());
  try {
    for (const db of await indexedDB.databases()) if (db.name?.startsWith(PREFIX)) listed.add(db.name);
  } catch {
    // Older browsers can't list databases; the registry covers what this app made.
  }
  const gone = [...listed].filter((n) => n.startsWith(prefix) && !keep.has(n));
  await Promise.all(gone.map(deleteDatabase));
  setRegistry(registry().filter((n) => !gone.includes(n)));
}
