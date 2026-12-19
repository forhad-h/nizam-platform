import { dominates, isLevel, LEVELS, levelsBetween, type Level, type RoomAccess } from "@nizam/core";
import type { LayerInfo } from "./access";

/**
 * Where annotations at each label live (Plan 06): up to the room's
 * classification in the room's own document, anything higher in that
 * level's layer document, which only operators cleared for it can open.
 */

/** The room's classification as a level; rooms of unknown classification count as UNCLASSIFIED. */
export function roomLevel(classification: string | undefined): Level {
  return isLevel(classification) ? classification : "UNCLASSIFIED";
}

/** The labels this operator may draw at in this room, lowest first. */
export function drawableLevels(roomClassification: Level, roomAccess: RoomAccess, layers: readonly LayerInfo[]): Level[] {
  const inRoom = roomAccess.draw ? levelsBetween("UNCLASSIFIED", roomClassification) : [];
  const above = layers.filter((l) => l.access.draw && !dominates(roomClassification, l.level)).map((l) => l.level);
  return LEVELS.filter((l) => inRoom.includes(l) || above.includes(l));
}

/** The labels an annotation in the room's own document may be changed to (layers hold one level each). */
export function relabelOptions(roomClassification: Level, layer: Level | null): Level[] {
  return layer ? [layer] : levelsBetween("UNCLASSIFIED", roomClassification);
}
