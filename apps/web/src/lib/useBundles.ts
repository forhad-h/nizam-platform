"use client";

import { decodeState, dominates, levelSchema, type Bundle, type Level } from "@nizam/core";
import { useCallback, useState } from "react";
import * as Y from "yjs";
import { z } from "zod";
import { apiUrl } from "./config";
import type { Collab } from "./useCollab";

const checkSchema = z.union([
  z.object({
    ok: z.literal(true),
    signedBy: z.string(),
    origin: z.string(),
    room: z.string(),
    classification: levelSchema,
    exportedAt: z.number(),
    exportedBy: z.string(),
    documents: z.array(z.object({ name: z.string(), level: levelSchema })),
    tracks: z.object({ from: z.number(), to: z.number(), count: z.number(), truncated: z.boolean() }).optional(),
  }),
  z.object({ ok: z.literal(false), reason: z.string() }),
]);
export type BundleSummary = Extract<z.infer<typeof checkSchema>, { ok: true }>;

export interface Bundles {
  /** Downloads a signed bundle of this room, with this many hours of aircraft history; resolves to an error message, or null. */
  exportRoom(hours: number): Promise<string | null>;
  /** A bundle read from a file and checked by the server, ready to merge. */
  checked: { summary: BundleSummary; bundle: Bundle } | null;
  /** Reads and checks a bundle file; resolves to an error message, or null. */
  check(file: File): Promise<string | null>;
  /** Merges the checked bundle into the maps this operator may edit, and its aircraft history into the record; says what went where. */
  merge(): Promise<string>;
  clear(): void;
}

/**
 * Air-gap transfer (Plan 14) in the web app. Export asks the API for a signed
 * bundle of the room and saves it as a file. Import reads a file, has the API
 * check its signature and marking, and merges each document into this room's
 * map or classified layer of the same level, where this operator may draw;
 * the collab server then checks every change as it does any other.
 */
export function useBundles(room: string, roomLevel: Level, collab: Collab, getAccessToken: () => Promise<string>): Bundles {
  const [checked, setChecked] = useState<Bundles["checked"]>(null);

  const exportRoom = useCallback(async (hours: number) => {
    const res = await fetch(`${apiUrl()}/api/rooms/${encodeURIComponent(room)}/bundle?hours=${hours}`, { headers: { authorization: `Bearer ${await getAccessToken()}` }, cache: "no-store" });
    if (!res.ok) return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `The API answered ${res.status}.`;
    const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `nizam-${room}.json`;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return null;
  }, [room, getAccessToken]);

  const check = useCallback(
    async (file: File) => {
      setChecked(null);
      let bundle: unknown;
      try {
        bundle = JSON.parse(await file.text());
      } catch {
        return "This file isn't a Nizam bundle.";
      }
      const res = await fetch(`${apiUrl()}/api/bundles/verify`, {
        method: "POST",
        headers: { authorization: `Bearer ${await getAccessToken()}`, "content-type": "application/json" },
        body: JSON.stringify(bundle),
      });
      const parsed = checkSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) return `The API answered ${res.status}.`;
      if (!parsed.data.ok) return parsed.data.reason;
      setChecked({ summary: parsed.data, bundle: bundle as Bundle });
      return null;
    },
    [getAccessToken],
  );

  const merge = useCallback(async () => {
    if (!checked) return "Choose a bundle first.";
    const merged: string[] = [];
    const skipped: string[] = [];
    for (const d of checked.bundle.documents) {
      const target = collab.docForLevel(d.level);
      const access = collab.accessOf({ layer: dominates(roomLevel, d.level) ? null : d.level });
      if (!target || !access.draw) {
        skipped.push(d.level);
        continue;
      }
      Y.applyUpdate(target, decodeState(d.state));
      merged.push(d.level);
    }
    let history = "";
    if (checked.summary.tracks) {
      const res = await fetch(`${apiUrl()}/api/bundles/import-tracks?room=${encodeURIComponent(room)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${await getAccessToken()}`, "content-type": "application/json" },
        body: JSON.stringify(checked.bundle),
      });
      const body = (await res.json().catch(() => null)) as { added?: number; of?: number; reason?: string; error?: string } | null;
      history = res.ok
        ? `Added ${body?.added ?? 0} of ${body?.of ?? 0} aircraft reports to the record (the rest were already there).`
        : `The aircraft history wasn't added: ${body?.reason ?? body?.error ?? `the API answered ${res.status}`}.`;
    }
    setChecked(null);
    return [
      merged.length ? `Merged the ${merged.join(", ")} map${merged.length > 1 ? "s" : ""} into room ${room}.` : "Nothing was merged.",
      skipped.length ? `Left out ${skipped.join(", ")}: you can't draw in that part of this room.` : "",
      history,
    ]
      .filter(Boolean)
      .join(" ");
  }, [checked, collab, room, roomLevel, getAccessToken]);

  return { exportRoom, checked, check, merge, clear: () => setChecked(null) };
}
