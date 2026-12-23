import {
  canRead,
  CLASSIFICATION_CODES,
  classificationBanner,
  classificationLevel,
  highestClassification,
  portionMark,
  type ClassificationCode,
} from "bayt-al-hikma/classification";
import { z } from "zod";

/**
 * Security labels (Plan 06), on the classification codes every platform
 * shares (bayt-al-hikma/classification): UNCLASSIFIED < CUI < CONFIDENTIAL <
 * SECRET < TOP_SECRET.
 *
 * The same scale is used for operators' clearances and for labels on data.
 * A clearance covers its own level and everything below it ("no read up").
 * The decisions are made by the Cerbos policies, which carry the same scale
 * (infra/cerbos/policies/constants.yaml). This module adds what Nizam needs
 * on top: exact codes only (old spellings like FOUO are refused, since the
 * policies match codes), level ranges for classified layers, and the
 * lower-case form used in document names.
 */
export const LEVELS = CLASSIFICATION_CODES;
export type Level = ClassificationCode;

export const levelSchema = z.enum(LEVELS);

/** Exactly one of the codes. */
export function isLevel(value: unknown): value is Level {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

/** Position on the scale, 0 for UNCLASSIFIED. */
export function rank(level: Level): number {
  return classificationLevel(level).rank;
}

/** Whether `a` is at least as high as `b`. */
export function dominates(a: Level, b: Level): boolean {
  return canRead(a, b);
}

/**
 * The highest of some labels: the aggregate classification of a set of
 * things shown or combined together. Nothing at all is UNCLASSIFIED.
 */
export function highest(...levels: ReadonlyArray<Level | null | undefined>): Level {
  return highestClassification(levels) as Level;
}

/** Every level from `from` up to `to`, inclusive, lowest first. */
export function levelsBetween(from: Level, to: Level): Level[] {
  return LEVELS.slice(rank(from), rank(to) + 1);
}

/** Every level strictly above `level`, lowest first. */
export function levelsAbove(level: Level): Level[] {
  return LEVELS.slice(rank(level) + 1);
}

/** Portion marking with parentheses: (U), (CUI), (C), (S), (TS). */
export function portion(level: Level): string {
  return portionMark(level);
}

/** The level written for people, as on a banner: "TOP SECRET". */
export function levelLabel(level: Level): string {
  return classificationBanner(level);
}

/** Lower-case form used in document names: "top_secret". */
export function levelSlug(level: Level): string {
  return level.toLowerCase();
}

export function levelFromSlug(slug: string): Level | null {
  const upper = slug.toUpperCase();
  return isLevel(upper) ? upper : null;
}
