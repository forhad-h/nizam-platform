import { z } from "zod";

/**
 * Security labels (Plan 06).
 *
 * The same ordered scale is used for operators' clearances and for the labels
 * on data. A clearance covers its own level and everything below it ("no read
 * up", the Bell-LaPadula simple security property). The decisions themselves
 * are made by the Cerbos policies, which carry the same scale
 * (infra/cerbos/policies/constants.yaml); this module describes labels and
 * applies the decisions to data.
 */
export const LEVELS = ["UNCLASSIFIED", "FOUO", "CONFIDENTIAL", "SECRET", "TOP_SECRET"] as const;
export type Level = (typeof LEVELS)[number];

export const levelSchema = z.enum(LEVELS);

export function isLevel(value: unknown): value is Level {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

/** Position on the scale, 0 for UNCLASSIFIED. */
export function rank(level: Level): number {
  return LEVELS.indexOf(level);
}

/** Whether `a` is at least as high as `b`. */
export function dominates(a: Level, b: Level): boolean {
  return rank(a) >= rank(b);
}

/**
 * The highest of some labels: the aggregate classification of a set of
 * things shown or combined together. Nothing at all is UNCLASSIFIED.
 */
export function highest(...levels: ReadonlyArray<Level | null | undefined>): Level {
  let top = 0;
  for (const l of levels) if (l) top = Math.max(top, rank(l));
  return LEVELS[top]!;
}

/** Every level from `from` up to `to`, inclusive, lowest first. */
export function levelsBetween(from: Level, to: Level): Level[] {
  return LEVELS.slice(rank(from), rank(to) + 1) as Level[];
}

/** Every level strictly above `level`, lowest first. */
export function levelsAbove(level: Level): Level[] {
  return LEVELS.slice(rank(level) + 1) as Level[];
}

/** Portion marking, as put in front of a paragraph or on a map label: (U), (FOUO), (C), (S), (TS). */
export const PORTION_MARK: Record<Level, string> = {
  UNCLASSIFIED: "U",
  FOUO: "FOUO",
  CONFIDENTIAL: "C",
  SECRET: "S",
  TOP_SECRET: "TS",
};

/** The level written for people: "TOP SECRET", "FOUO". */
export function levelLabel(level: Level): string {
  return level.replace("_", " ");
}

/** Lower-case form used in document names: "top_secret". */
export function levelSlug(level: Level): string {
  return level.toLowerCase();
}

export function levelFromSlug(slug: string): Level | null {
  const upper = slug.toUpperCase();
  return isLevel(upper) ? upper : null;
}
