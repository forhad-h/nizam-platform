import { CLASSIFICATION_CODES, type ClassificationCode } from "bayt-al-hikma/classification";
import { highest, isLevel, levelFromSlug, levelSlug, type Level } from "./classification";
import type { BBox } from "./geo";

/**
 * The vocabulary authorization works in (Plan 05). The decisions themselves
 * are made by the Cerbos policies in infra/cerbos/policies; this module only
 * describes the things those policies are asked about.
 */

/**
 * Clearance levels, lowest first: the classification codes every platform
 * shares (bayt-al-hikma/classification), so UNCLASSIFIED, CUI, CONFIDENTIAL,
 * SECRET, TOP_SECRET. Plan 06 puts the same labels on data.
 */
export const CLEARANCES = CLASSIFICATION_CODES;
export type Clearance = ClassificationCode;

/** Exactly one of the codes. Old spellings (FOUO, "TOP SECRET") are not clearances here: the policies match codes. */
export function isClearance(value: unknown): value is Clearance {
  return isLevel(value);
}

/** Regions an operator can be assigned to cover. `"*"` in a token means all of them. */
export interface Region {
  id: string;
  name: string;
  bbox: BBox;
}

/**
 * The demo theatre, split into two sectors at 24°N so the default track box
 * (22-26°N) has traffic in both. A real deployment would load these.
 */
export const REGIONS: readonly Region[] = [
  { id: "strait-north", name: "Strait north", bbox: { minLat: 24, minLon: 116, maxLat: 28, maxLon: 125 } },
  { id: "strait-south", name: "Strait south", bbox: { minLat: 20, minLon: 116, maxLat: 24, maxLon: 125 } },
];

/** Where a track is when it's in none of the known regions. Only operators who cover every region see it. */
export const OUTSIDE_REGION = "outside";

/** The region a position falls in. A point on a shared border belongs to the region whose minimum it is. */
export function regionOf(lat: number, lon: number): string {
  for (const r of REGIONS) {
    const { minLat, minLon, maxLat, maxLon } = r.bbox;
    if (lat >= minLat && lat < maxLat && lon >= minLon && lon < maxLon) return r.id;
  }
  return OUTSIDE_REGION;
}

/** Need-to-know compartments. Each feed's tracks sit in one. */
export const COMPARTMENTS = ["air", "maritime"] as const;
export type Compartment = (typeof COMPARTMENTS)[number];

/**
 * Open information that needs no need-to-know, such as earthquakes (Plan
 * 06b): still limited by region, role and label, but in no compartment.
 */
export const OPEN_COMPARTMENT = "public";

/** Every part of the picture: the compartments, and the open part. */
export const PICTURE_COMPARTMENTS = [...COMPARTMENTS, OPEN_COMPARTMENT] as const;
export type PictureCompartment = (typeof PICTURE_COMPARTMENTS)[number];

/** Feeds of open information. */
const OPEN_SOURCES = new Set(["usgs", "synthetic-quakes"]);

/** The part of the picture a feed belongs to: earthquakes are open, every aircraft feed so far is ADS-B (air). */
export function compartmentOf(source: string): PictureCompartment {
  return OPEN_SOURCES.has(source) ? OPEN_COMPARTMENT : "air";
}

/** A shared map and what it takes to open it. */
export interface Room {
  /** As in /?room=name. */
  name: string;
  title: string;
  /** The lowest clearance that may open it. */
  classification: Clearance;
  /** Region it covers, or "" if it isn't tied to one. */
  region: string;
  /** Compartments an operator must be read into. */
  compartments: Compartment[];
}

/**
 * The rooms Nizam knows about. Any other room name is an open, unclassified
 * room, so ad-hoc maps (`/?room=anything`) keep working; who may draw or
 * administer there is still up to the policies.
 */
export const ROOMS: readonly Room[] = [
  { name: "default", title: "Common picture", classification: "UNCLASSIFIED", region: "", compartments: [] },
  { name: "sentinel", title: "Sentinel (northern air watch)", classification: "CONFIDENTIAL", region: "strait-north", compartments: ["air"] },
  { name: "harbor", title: "Harbor (southern maritime cell)", classification: "SECRET", region: "strait-south", compartments: ["maritime"] },
];

export function roomFor(name: string): Room {
  return ROOMS.find((r) => r.name === name) ?? { name, title: name, classification: "UNCLASSIFIED", region: "", compartments: [] };
}

/** Room names as the web app makes them from `?room=`. */
export const ROOM_NAME = /^[a-z0-9-]{1,48}$/;

/**
 * Collab documents are named "map-<room>" for the room itself, and
 * "map-<room>.<level>" for a classified layer of it (Plan 06), e.g.
 * "map-default.secret".
 *
 * A Yjs document reaches every client that opens it whole, so it can't hide
 * some annotations from some of them. A room therefore keeps annotations
 * labelled up to its own classification in its main document, and anything
 * labelled higher in a separate layer document per level, which only
 * operators cleared for that level may open ("no read up").
 */
export interface MapDocument {
  room: string;
  /** The layer's level, or null for the room's main document. */
  layer: Level | null;
}

export function mapDocumentName(room: string, layer: Level | null = null): string {
  return layer ? `map-${room}.${levelSlug(layer)}` : `map-${room}`;
}

/** Splits a document name into room and layer. Unknown layer suffixes are left in the room name, which then won't be a valid room. */
export function parseMapDocument(documentName: string): MapDocument {
  const name = documentName.startsWith("map-") ? documentName.slice(4) : documentName;
  const dot = name.lastIndexOf(".");
  if (dot > 0) {
    const layer = levelFromSlug(name.slice(dot + 1));
    if (layer) return { room: name.slice(0, dot), layer };
  }
  return { room: name, layer: null };
}

/**
 * The room as the policies see it for one of its documents: a layer is a room
 * of its own, classified at the layer's level (and never below the room).
 */
export function roomForDocument(doc: MapDocument): Room {
  const room = roomFor(doc.room);
  return doc.layer ? { ...room, classification: highest(room.classification, doc.layer) } : room;
}

/**
 * The labels annotations in a document may carry: anything up to the room's
 * classification in the room's main document, exactly the layer's level in a
 * layer. Nothing above the document's own level may be written into it,
 * since everyone who can open it would read it.
 */
export function labelRange(doc: MapDocument): { min: Level; max: Level } {
  const room = roomForDocument(doc);
  return doc.layer ? { min: room.classification, max: room.classification } : { min: "UNCLASSIFIED", max: room.classification };
}

/** The room a collab document belongs to. */
export function roomOfDocument(documentName: string): string {
  return parseMapDocument(documentName).room;
}

export const ROOM_ACTIONS = ["read", "draw", "admin"] as const;
export type RoomAction = (typeof ROOM_ACTIONS)[number];

/**
 * What one operator may do in one room:
 * read (open and follow it), draw (add annotations, change their own),
 * admin (change or remove anyone's).
 */
export type RoomAccess = Record<RoomAction, boolean>;

export const NO_ACCESS: RoomAccess = { read: false, draw: false, admin: false };

/** Whether an operator with this access may change or remove an annotation. */
export function canEditAnnotation(access: RoomAccess, operatorId: string, annotation: { createdById?: string | undefined }): boolean {
  if (!access.read || !access.draw) return false;
  return access.admin || annotation.createdById === operatorId;
}
