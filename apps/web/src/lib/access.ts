import { isClearance, levelSchema, ROOM_ACTIONS, REGIONS, type RoomAccess } from "@nizam/core";
import { classificationBanner } from "bayt-al-hikma/classification";
import { z } from "zod";

/** What GET /api/me says about the signed-in operator. */
export const meSchema = z.object({
  sub: z.string(),
  username: z.string(),
  name: z.string(),
  roles: z.array(z.string()),
  clearance: z.string().nullable(),
  regions: z.array(z.string()),
  needToKnow: z.array(z.string()),
  /** Whether the policies let this operator read the audit log (Plan 15). */
  mayReadAudit: z.boolean().optional(),
});
export type Me = z.infer<typeof meSchema>;

const accessSchema = z.object(Object.fromEntries(ROOM_ACTIONS.map((a) => [a, z.boolean()])) as Record<keyof RoomAccess, z.ZodBoolean>);

/** A classified layer of the room the operator may open (annotations labelled above the room). */
export const layerInfoSchema = z.object({
  level: levelSchema,
  /** Its collab document, e.g. "map-default.secret". */
  document: z.string(),
  access: accessSchema,
});
export type LayerInfo = z.infer<typeof layerInfoSchema>;

/** GET /api/rooms/:name. Rooms the operator may not open come back with only a name. */
export const roomInfoSchema = z.object({
  name: z.string(),
  title: z.string().optional(),
  classification: z.string().optional(),
  region: z.string().optional(),
  compartments: z.array(z.string()).optional(),
  access: accessSchema,
  layers: z.array(layerInfoSchema).optional(),
});
export type RoomInfo = z.infer<typeof roomInfoSchema>;

export const roomListSchema = z.object({ rooms: z.array(roomInfoSchema) });

/** The operator's highest Nizam role, for display. */
export function roleLabel(roles: readonly string[]): string {
  if (roles.includes("supervisor")) return "Supervisor";
  if (roles.includes("operator")) return "Operator";
  if (roles.includes("viewer")) return "Viewer";
  return "No role";
}

/** In a room: what this operator can do there, in a word. */
export function accessLabel(access: RoomAccess): string {
  return access.admin ? "Supervising" : access.draw ? "Drawing" : access.read ? "Read only" : "No access";
}

export function regionLabel(id: string): string {
  if (id === "*") return "All regions";
  return REGIONS.find((r) => r.id === id)?.name ?? id;
}

/** Classification banner colours, after the usual US marking conventions. */
export function classificationTone(level: string | undefined): string {
  switch (level) {
    case "TOP_SECRET":
      return "bg-amber-400 text-black";
    case "SECRET":
      return "bg-red-700 text-white";
    case "CONFIDENTIAL":
      return "bg-blue-700 text-white";
    case "CUI":
      return "bg-purple-800 text-white";
    case "UNCLASSIFIED":
      return "bg-green-700 text-white";
    default:
      return "bg-muted text-muted-foreground";
  }
}

export function classificationLabel(level: string | undefined | null): string {
  return isClearance(level) ? classificationBanner(level) : "UNKNOWN";
}

/**
 * The sidebar is composed from panels, each shown only to operators whose
 * access calls for it. The server enforces the same rules; this keeps people
 * from being offered what they can't do.
 */
export type PanelId = "operators" | "alerts" | "draw" | "annotations" | "coas" | "compare" | "reviews" | "supervision" | "air" | "hazards";

export interface PanelContext {
  access: RoomAccess;
  /** Track slices the operator may view (from the API). */
  scope: readonly string[];
}

export const PANELS: ReadonlyArray<{ id: PanelId; show: (c: PanelContext) => boolean }> = [
  { id: "operators", show: () => true },
  // Geofence alerts come from the live picture.
  { id: "alerts", show: (c) => c.scope.length > 0 },
  { id: "draw", show: (c) => c.access.draw },
  { id: "annotations", show: () => true },
  // Courses of action (Plan 11): everyone in the room reads them; the panel offers only what their access allows.
  { id: "coas", show: () => true },
  { id: "compare", show: () => true },
  // After-action reviews (Plan 16): read by everyone in the room, written by those who may draw.
  { id: "reviews", show: () => true },
  { id: "supervision", show: (c) => c.access.admin },
  { id: "air", show: (c) => c.scope.some((s) => s.endsWith(":air")) },
  { id: "hazards", show: (c) => c.scope.some((s) => s.endsWith(":public")) },
];

export function panelsFor(context: PanelContext): PanelId[] {
  return PANELS.filter((p) => p.show(context)).map((p) => p.id);
}
