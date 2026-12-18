import { z } from "zod";
import { lngLatSchema } from "./geo";

/** High-contrast colors that read on both light and dark basemaps. */
export const OPERATOR_COLORS = [
  "#e6194b",
  "#3cb44b",
  "#4363d8",
  "#f58231",
  "#911eb4",
  "#42d4f4",
  "#f032e6",
  "#bfef45",
  "#469990",
  "#9a6324",
] as const;

const CALLSIGNS = [
  "Falcon",
  "Kestrel",
  "Osprey",
  "Raven",
  "Harrier",
  "Condor",
  "Merlin",
  "Sparrow",
  "Heron",
  "Shrike",
] as const;

/** Stable 32-bit FNV-1a hash, used to derive colors from ids. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function colorForId(id: string): string {
  return OPERATOR_COLORS[hashString(id) % OPERATOR_COLORS.length]!;
}

/** A throwaway operator callsign until real identity (Keycloak) lands. */
export function randomCallsign(random: () => number = Math.random): string {
  const name = CALLSIGNS[Math.floor(random() * CALLSIGNS.length)]!;
  const num = Math.floor(random() * 90) + 10;
  return `${name}-${num}`;
}

export const operatorSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type Operator = z.infer<typeof operatorSchema>;

/** What each client publishes through Yjs awareness. */
export const presenceSchema = z.object({
  operator: operatorSchema,
  cursor: lngLatSchema.nullable().default(null),
  /** Id of the annotation the operator has selected, if any. */
  selection: z.string().nullable().default(null),
});
export type Presence = z.infer<typeof presenceSchema>;

export interface PeerPresence extends Presence {
  clientId: number;
}

/**
 * Turns the raw awareness map into validated peers, excluding our own client
 * and anything malformed.
 */
export function peersFromAwareness(
  states: Map<number, Record<string, unknown>>,
  localClientId: number,
): PeerPresence[] {
  const peers: PeerPresence[] = [];
  for (const [clientId, state] of states) {
    if (clientId === localClientId) continue;
    const parsed = presenceSchema.safeParse(state);
    if (parsed.success) peers.push({ clientId, ...parsed.data });
  }
  return peers.sort((a, b) => a.operator.name.localeCompare(b.operator.name));
}
