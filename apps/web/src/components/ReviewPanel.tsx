"use client";

import { addReview, appendReviewNotes, removeReview, setReviewNotes, updateReview, type Level, type Review, type RoomAccess } from "@nizam/core";
import { Download, History, ListPlus, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type * as Y from "yjs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { recordOutline, reviewMarkdown } from "@/lib/reviews";
import type { Reviews } from "@/lib/useReviews";

const toLocalInput = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => new Date(v).getTime();

export interface ReviewPanelProps {
  doc: Y.Doc;
  reviews: Reviews;
  access: RoomAccess;
  room: string;
  roomLevel: Level;
  me: { sub: string; name: string };
  /** Starts replay at a moment, so the period under review can be watched again. */
  onReplay: (at: number) => void;
}

/**
 * After-action reviews (Plan 16): notes on a period, written together and
 * filled from the record of alerts, anomalies and decisions. The period can
 * be replayed, and a review downloaded as Markdown for a briefing.
 */
export function ReviewPanel({ doc, reviews, access, room, roomLevel, me, onReplay }: ReviewPanelProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const open = reviews.reviews.find((r) => r.id === openId) ?? null;

  return (
    <div className="space-y-2" data-testid="reviews">
      <ul className="space-y-1">
        {reviews.reviews.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className={`hover:bg-accent w-full truncate rounded px-1 py-0.5 text-left text-sm ${r.id === openId ? "bg-accent" : ""}`}
              onClick={() => setOpenId(r.id === openId ? null : r.id)}
            >
              {r.title || "Untitled review"} <span className="text-muted-foreground text-xs">{new Date(r.from).toLocaleDateString()}</span>
            </button>
          </li>
        ))}
        {reviews.reviews.length === 0 ? <li className="text-muted-foreground text-xs">No reviews in this room yet.</li> : null}
      </ul>
      {access.draw ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            const to = Date.now();
            setOpenId(addReview(doc, { title: "Untitled review", from: to - 3_600_000, to, createdBy: me.name, createdById: me.sub }).id);
          }}
        >
          <Plus />
          New review
        </Button>
      ) : null}
      {open ? <ReviewEditor key={open.id} review={open} {...{ doc, reviews, access, room, roomLevel, me, onReplay, setMessage }} onRemoved={() => setOpenId(null)} /> : null}
      {message ? (
        <p role="alert" className="text-destructive text-xs">
          {message}
        </p>
      ) : null}
    </div>
  );
}

function ReviewEditor(props: ReviewPanelProps & { review: Review; setMessage: (m: string | null) => void; onRemoved: () => void }) {
  const { doc, review, reviews, access, room, roomLevel, me, onReplay, setMessage } = props;
  const editable = access.draw;
  const [filling, setFilling] = useState(false);

  return (
    <div className="space-y-2 rounded-md border p-2" data-testid="review-editor">
      <Input value={review.title} disabled={!editable} onChange={(e) => updateReview(doc, review.id, { title: e.target.value })} aria-label="Review title" className="h-7 text-sm" />
      <div className="flex gap-1">
        <input
          type="datetime-local"
          className="border-input bg-background h-6 min-w-0 flex-1 rounded border px-1 text-[11px]"
          value={toLocalInput(review.from)}
          disabled={!editable}
          aria-label="Review from"
          onChange={(e) => e.target.value && updateReview(doc, review.id, { from: fromLocalInput(e.target.value) })}
        />
        <input
          type="datetime-local"
          className="border-input bg-background h-6 min-w-0 flex-1 rounded border px-1 text-[11px]"
          value={toLocalInput(review.to)}
          disabled={!editable}
          aria-label="Review to"
          onChange={(e) => e.target.value && updateReview(doc, review.id, { to: fromLocalInput(e.target.value) })}
        />
      </div>
      <textarea
        className="border-input bg-background min-h-32 w-full rounded-md border p-1.5 text-xs"
        value={review.notes}
        disabled={!editable}
        placeholder="What happened, what went well, what to change."
        onChange={(e) => setReviewNotes(doc, review.id, e.target.value)}
        aria-label="Review notes"
      />
      <div className="flex flex-wrap gap-1">
        {editable ? (
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={filling}
            onClick={() => {
              setFilling(true);
              reviews
                .record(review.from, review.to, roomLevel)
                .then((events) => {
                  appendReviewNotes(doc, review.id, recordOutline(events, roomLevel, review.from, review.to));
                  setMessage(null);
                })
                .catch((err: unknown) => setMessage(err instanceof Error ? err.message : String(err)))
                .finally(() => setFilling(false));
            }}
          >
            <ListPlus />
            {filling ? "Adding…" : "Add the record"}
          </Button>
        ) : null}
        <Button type="button" size="xs" variant="outline" onClick={() => onReplay(review.from)}>
          <History />
          Replay this period
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([reviewMarkdown(review, room, roomLevel)], { type: "text/markdown" }));
            const a = Object.assign(document.createElement("a"), { href: url, download: `${(review.title || "review").replace(/[^\w-]+/g, "-").toLowerCase()}.md` });
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          <Download />
          Download
        </Button>
        {editable && (access.admin || review.createdById === me.sub) ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-destructive ms-auto"
            onClick={() => {
              if (window.confirm(`Delete the review "${review.title}" for everyone?`)) {
                removeReview(doc, review.id);
                props.onRemoved();
              }
            }}
          >
            <Trash2 />
            Delete
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">The notes are marked like the room and seen by everyone in it; the record you add is written as someone cleared to the room&apos;s level would see it, and leaves out anything labelled higher.</p>
    </div>
  );
}
