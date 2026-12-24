import type { Identity } from "@nizam/auth";
import { dominates, isLevel, type Room, type RoomAccess } from "@nizam/core";
import { AuthzUnavailable, sliceKey, type Authorizer, type TrackSlice } from "./authorizer";

export interface StaticAuthorizerRules {
  room?: (user: Identity, room: Room) => RoomAccess;
  track?: (user: Identity, slice: TrackSlice) => boolean;
  audit?: (user: Identity) => boolean;
}

/**
 * A stand-in for Cerbos in unit tests of the enforcement points. The defaults
 * are a rough sketch of the real policies (roles give actions; regions and
 * clearance limit tracks); the policies themselves are tested with `cerbos compile`
 * (infra/cerbos/policies/tests) and against a live PDP in cerbos.integration.test.ts.
 */
export function createStaticAuthorizer(rules: StaticAuthorizerRules = {}): Authorizer {
  const room =
    rules.room ??
    ((user: Identity) => {
      const has = (r: string) => user.roles.includes(r);
      const read = has("viewer") || has("operator") || has("supervisor");
      return { read, draw: has("operator") || has("supervisor"), admin: has("supervisor") };
    });
  const track =
    rules.track ??
    ((user: Identity, slice: TrackSlice) =>
      (user.regions.includes("*") || user.regions.includes(slice.region)) &&
      isLevel(user.clearance) &&
      dominates(user.clearance, slice.classification ?? "UNCLASSIFIED"));
  return {
    async rooms(user, rooms) {
      return new Map(rooms.map((r) => [r.name, room(user, r)]));
    },
    async trackSlices(user, slices) {
      return new Set(slices.filter((s) => track(user, s)).map(sliceKey));
    },
    async mayReadAudit(user) {
      return (rules.audit ?? ((u: Identity) => u.roles.includes("supervisor")))(user);
    },
  };
}

/** An authorizer whose decision point is down. */
export function createUnavailableAuthorizer(): Authorizer {
  const fail = async (): Promise<never> => {
    throw new AuthzUnavailable("cannot check access: policy decision point unreachable");
  };
  return { rooms: fail, trackSlices: fail, mayReadAudit: fail };
}
