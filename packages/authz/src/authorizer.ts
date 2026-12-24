import { HTTP } from "@cerbos/http";
import type { Identity } from "@nizam/auth";
import { OPEN_COMPARTMENT, ROOM_ACTIONS, type Level, type Room, type RoomAccess } from "@nizam/core";

/** The most resources Cerbos decides on in one request (its default limit). */
const MAX_RESOURCES_PER_CHECK = 50;

/** Cerbos on its default local port (see docker-compose.yml). */
export const DEFAULT_CERBOS_URL = "http://localhost:3592";

export function cerbosUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return (env.CERBOS_URL || DEFAULT_CERBOS_URL).replace(/\/$/, "");
}

/**
 * A slice of the live picture: one region of one compartment, e.g.
 * strait-north / air, and optionally one security label within it (Plan 06),
 * e.g. the SECRET tracks or fields in strait-north / air.
 */
export interface TrackSlice {
  region: string;
  compartment: string;
  /** Unlabelled slices are asked about as UNCLASSIFIED. */
  classification?: Level;
}

/** "strait-north:air", or "strait-north:air:SECRET" for a labelled slice. */
export const sliceKey = (s: TrackSlice): string => `${s.region}:${s.compartment}${s.classification ? `:${s.classification}` : ""}`;

/**
 * Thrown when no decision could be had (the policy decision point is down or
 * misbehaving). Callers refuse access: authorization fails closed.
 */
export class AuthzUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthzUnavailable";
  }
}

/**
 * What the services ask. One implementation talks to Cerbos; tests can pass
 * a stand-in (see @nizam/authz/testing).
 */
export interface Authorizer {
  /** What the operator may do in each room, keyed by room name. */
  rooms(user: Identity, rooms: readonly Room[]): Promise<Map<string, RoomAccess>>;
  /** The slices of the picture (labelled or not) the operator may view, as sliceKey()s. */
  trackSlices(user: Identity, slices: readonly TrackSlice[]): Promise<Set<string>>;
  /** Whether the operator may read the audit log (Plan 15). */
  mayReadAudit(user: Identity): Promise<boolean>;
}

export async function roomAccess(authz: Authorizer, user: Identity, room: Room): Promise<RoomAccess> {
  return (await authz.rooms(user, [room])).get(room.name)!;
}

/** The Cerbos principal for an operator: their roles and the attributes the policies check. */
export function principalFor(user: Identity) {
  return {
    id: user.sub,
    roles: user.roles.length > 0 ? user.roles : ["anonymous"],
    attr: {
      username: user.username,
      ...(user.clearance ? { clearance: user.clearance } : {}),
      regions: user.regions,
      needToKnow: user.needToKnow,
    },
  };
}

export interface CerbosAuthorizerOptions {
  /** Base URL of the Cerbos HTTP API, e.g. http://localhost:3592. */
  url: string;
  timeoutMs?: number;
}

/** Asks a Cerbos policy decision point (policies in infra/cerbos/policies). */
export function createCerbosAuthorizer(opts: CerbosAuthorizerOptions): Authorizer & { readonly url: string } {
  const cerbos = new HTTP(opts.url);
  const timeoutMs = opts.timeoutMs ?? 3_000;

  const ask = async <T>(what: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    try {
      return await run(AbortSignal.timeout(timeoutMs));
    } catch (err) {
      throw new AuthzUnavailable(`cannot check ${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return {
    url: opts.url,

    async rooms(user, rooms) {
      const out = new Map<string, RoomAccess>();
      if (rooms.length === 0) return out;
      const decision = await ask("room access", (signal) =>
        cerbos.checkResources(
          {
            principal: principalFor(user),
            resources: rooms.map((room) => ({
              resource: {
                kind: "room",
                id: room.name,
                attr: { classification: room.classification, region: room.region, compartments: room.compartments },
              },
              actions: [...ROOM_ACTIONS],
            })),
          },
          { signal },
        ),
      );
      for (const room of rooms) {
        const allowed = (action: string) => decision.isAllowed({ resource: { kind: "room", id: room.name }, action }) === true;
        out.set(room.name, { read: allowed("read"), draw: allowed("draw"), admin: allowed("admin") });
      }
      return out;
    },

    async trackSlices(user, slices) {
      const out = new Set<string>();
      // Cerbos takes at most 50 resources per request.
      for (let i = 0; i < slices.length; i += MAX_RESOURCES_PER_CHECK) {
        const batch = slices.slice(i, i + MAX_RESOURCES_PER_CHECK);
        const decision = await ask("track access", (signal) =>
          cerbos.checkResources(
            {
              principal: principalFor(user),
              resources: batch.map((slice) => ({
                resource: {
                  kind: "track",
                  id: sliceKey(slice),
                  attr: {
                    classification: slice.classification ?? "UNCLASSIFIED",
                    region: slice.region,
                    // Open information sits in no compartment.
                    compartments: slice.compartment === OPEN_COMPARTMENT ? [] : [slice.compartment],
                  },
                },
                actions: ["view"],
              })),
            },
            { signal },
          ),
        );
        for (const slice of batch) {
          if (decision.isAllowed({ resource: { kind: "track", id: sliceKey(slice) }, action: "view" }) === true) out.add(sliceKey(slice));
        }
      }
      return out;
    },

    async mayReadAudit(user) {
      const decision = await ask("audit access", (signal) =>
        cerbos.checkResource({ principal: principalFor(user), resource: { kind: "audit_log", id: "nizam" }, actions: ["read"] }, { signal }),
      );
      return decision.isAllowed("read") === true;
    },
  };
}
