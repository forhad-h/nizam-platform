import { dominates, levelLabel, type Level, type Review } from "@nizam/core";
import type { TimelineEvent } from "./useReplay";

const time = (ms: number) => new Date(ms).toLocaleString();
const KIND: Record<TimelineEvent["kind"], string> = { alert: "Alert", anomaly: "Anomaly", decision: "Decision" };

/**
 * The record of a period as text to add to a review's notes: alerts,
 * anomalies and decisions in order, with counts. The notes live in the room's
 * own document, which everyone in the room reads, so entries labelled above
 * the room are left out (and counted), whatever the writer may see.
 */
export function recordOutline(events: readonly TimelineEvent[], roomLevel: Level, from: number, to: number): string {
  const shown = events.filter((e) => e.at >= from && e.at <= to && dominates(roomLevel, e.classification));
  const withheld = events.filter((e) => e.at >= from && e.at <= to).length - shown.length;
  const count = (k: TimelineEvent["kind"]) => shown.filter((e) => e.kind === k).length;
  const lines = [
    `From the record, ${time(from)} to ${time(to)}: ${count("alert")} alerts, ${count("anomaly")} anomalies, ${count("decision")} decisions on plans.`,
    ...shown.map((e) => `- ${new Date(e.at).toLocaleTimeString()} ${KIND[e.kind]} (${e.severity}): ${e.text}`),
  ];
  if (shown.length === 0) lines.push("- Nothing was recorded in this period.");
  if (withheld > 0) lines.push(`(${withheld} entries labelled above this room's ${levelLabel(roomLevel)} were left out.)`);
  return lines.join("\n");
}

/** A review as Markdown, for a briefing or the record. */
export function reviewMarkdown(review: Review, room: string, roomLevel: Level): string {
  return [
    `# ${review.title || "After-action review"}`,
    "",
    `Room ${room}, marked ${levelLabel(roomLevel)}. Period ${time(review.from)} to ${time(review.to)}. Started by ${review.createdBy}.`,
    "",
    review.notes || "(No notes yet.)",
    "",
  ].join("\n");
}
