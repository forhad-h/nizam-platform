import type { WargameResult } from "@nizam/core";

/** A share as a whole percentage. */
export const pct = (share: number) => `${Math.round(share * 100)}%`;

/** How a wargame came out, in a line. */
export function wargameLine(r: WargameResult | null | undefined): string {
  if (!r) return "Add phases to wargame this plan.";
  const parts = [`Works in ${pct(r.success)} of ${r.runs.toLocaleString("en")} runs`, `on time in ${pct(r.onTime)}`];
  if (r.p90 > r.plannedEnd) parts.push(`9 in 10 finish by ${new Date(r.p90).toLocaleString()}`);
  return `${parts.join(", ")}.${r.weakest ? ` Weakest phase: ${r.weakest.name} (fails in ${pct(r.weakest.failRate)}).` : ""}`;
}
