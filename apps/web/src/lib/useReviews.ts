"use client";

import { levelSchema, listReviews, REVIEW_NOTES_KEY, REVIEWS_KEY, type Level, type Review } from "@nizam/core";
import { useCallback, useEffect, useState } from "react";
import type * as Y from "yjs";
import { z } from "zod";
import { apiUrl } from "./config";
import type { TimelineEvent } from "./useReplay";
import { apiErrorOf } from "./apiErrors";

const eventsSchema = z.object({
  events: z.array(z.object({ at: z.number(), kind: z.enum(["alert", "anomaly", "decision"]), severity: z.string(), text: z.string(), classification: levelSchema })),
});

export interface Reviews {
  reviews: Review[];
  /** What the record holds for the room in a period, as this operator may see it, no higher than `level`. */
  record(from: number, to: number, level?: Level): Promise<TimelineEvent[]>;
}

/** The room's after-action reviews (Plan 16), live from the map document, and the record to fill them from. */
export function useReviews(room: string, doc: Y.Doc, getAccessToken: () => Promise<string>): Reviews {
  const [reviews, setReviews] = useState<Review[]>(() => listReviews(doc));
  useEffect(() => {
    const update = () => setReviews(listReviews(doc));
    const maps = [doc.getMap(REVIEWS_KEY), doc.getMap(REVIEW_NOTES_KEY)];
    for (const m of maps) m.observeDeep(update);
    update();
    return () => {
      for (const m of maps) m.unobserveDeep(update);
    };
  }, [doc]);

  const record = useCallback(
    async (from: number, to: number, level?: Level) => {
      const q = new URLSearchParams({ room, from: String(Math.round(from)), to: String(Math.round(to)), ...(level ? { level } : {}) });
      const res = await fetch(`${apiUrl()}/api/replay/events?${q}`, {
        headers: { authorization: `Bearer ${await getAccessToken()}` },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(await apiErrorOf(res, res.status === 404 ? "This server keeps no record of events." : undefined));
      return eventsSchema.parse(await res.json()).events satisfies TimelineEvent[];
    },
    [room, getAccessToken],
  );

  return { reviews, record };
}
