import type { Identity } from "@nizam/auth";
import { roomFor, roomForDocument, ROOMS } from "@nizam/core";
import { describe, expect, it } from "vitest";
import { ALL_LABELLED_TRACK_SLICES, ALL_TRACK_SLICES, AuthzUnavailable, createCerbosAuthorizer } from "./index";

/**
 * The services' questions answered by a real Cerbos PDP running the policies
 * in infra/cerbos/policies, for the demo operators as Keycloak describes them.
 * Runs when CERBOS_URL is set (`pnpm services:up`; CI starts Cerbos).
 */
const CERBOS_URL = process.env.CERBOS_URL;

const operator = (username: string, roles: string[], clearance: string | null, regions: string[], needToKnow: string[]): Identity => ({
  sub: `user-${username}`,
  username,
  name: username,
  email: null,
  roles: ["default-roles-nizam", ...roles],
  clearance,
  regions,
  needToKnow,
  expiresAt: Date.now() + 300_000,
});

const amira = operator("amira", ["operator", "supervisor"], "SECRET", ["*"], ["air", "maritime"]);
const bilal = operator("bilal", ["operator"], "CONFIDENTIAL", ["strait-north"], ["air"]);
const chen = operator("chen", ["operator"], "SECRET", ["strait-south"], ["air", "maritime"]);
const dana = operator("dana", ["viewer"], "UNCLASSIFIED", ["*"], ["air"]);

const actions = (a: { read: boolean; draw: boolean; admin: boolean } | undefined) =>
  a ? (["read", "draw", "admin"] as const).filter((k) => a[k]).join(",") || "none" : "missing";

describe.skipIf(!CERBOS_URL)("Cerbos authorizer (live PDP)", () => {
  const authz = createCerbosAuthorizer({ url: CERBOS_URL! });

  it("lets only cleared supervisors read the audit log", async () => {
    const readers = [];
    for (const user of [amira, bilal, chen, dana]) if (await authz.mayReadAudit(user)) readers.push(user.username);
    expect(readers).toEqual(["amira"]);
  });

  it("gives each demo operator different rights in the demo rooms", async () => {
    const table: Record<string, Record<string, string>> = {};
    for (const user of [amira, bilal, chen, dana]) {
      const access = await authz.rooms(user, [...ROOMS, roomFor("adhoc-room")]);
      table[user.username] = Object.fromEntries([...access].map(([room, a]) => [room, actions(a)]));
    }
    expect(table).toEqual({
      amira: { default: "read,draw,admin", sentinel: "read,draw,admin", harbor: "read,draw,admin", "adhoc-room": "read,draw,admin" },
      bilal: { default: "read,draw", sentinel: "read,draw", harbor: "none", "adhoc-room": "read,draw" },
      chen: { default: "read,draw", sentinel: "none", harbor: "read,draw", "adhoc-room": "read,draw" },
      dana: { default: "read", sentinel: "none", harbor: "none", "adhoc-room": "read" },
    });
  });

  it("refuses operators whose tokens carry no clearance", async () => {
    const bare = operator("bare", ["supervisor"], null, [], []);
    expect(actions((await authz.rooms(bare, [roomFor("default")])).get("default"))).toBe("none");
  });

  it("limits the air picture by region and need-to-know", async () => {
    const view = async (user: Identity) => [...(await authz.trackSlices(user, ALL_TRACK_SLICES))].sort();
    expect(await view(amira)).toEqual([
      "outside:air",
      "outside:maritime",
      "outside:public",
      "strait-north:air",
      "strait-north:maritime",
      "strait-north:public",
      "strait-south:air",
      "strait-south:maritime",
      "strait-south:public",
    ]);
    // Open information (earthquakes) needs no need-to-know, only the region.
    expect(await view(bilal)).toEqual(["strait-north:air", "strait-north:public"]);
    expect(await view(chen)).toEqual(["strait-south:air", "strait-south:maritime", "strait-south:public"]);
    expect(await view(dana)).toEqual(["outside:air", "outside:public", "strait-north:air", "strait-north:public", "strait-south:air", "strait-south:public"]);
  });

  it("lets operators read labels only up to their clearance", async () => {
    const levels = async (user: Identity) =>
      [...(await authz.trackSlices(user, ALL_LABELLED_TRACK_SLICES))].filter((k) => k.startsWith("strait-north:air:")).map((k) => k.split(":")[2]);
    expect(await levels(amira)).toEqual(["UNCLASSIFIED", "CUI", "CONFIDENTIAL", "SECRET"]);
    expect(await levels(bilal)).toEqual(["UNCLASSIFIED", "CUI", "CONFIDENTIAL"]);
    expect(await levels(dana)).toEqual(["UNCLASSIFIED"]);
  });

  it("opens a room's classified layer only to operators cleared for it", async () => {
    const layer = { ...roomForDocument({ room: "default", layer: "SECRET" }), name: "default.secret" };
    const table: Record<string, string> = {};
    for (const user of [amira, bilal, chen, dana]) table[user.username] = actions((await authz.rooms(user, [layer])).get("default.secret"));
    expect(table).toEqual({ amira: "read,draw,admin", bilal: "none", chen: "read,draw", dana: "none" });
  });

  it("fails closed when the PDP can't be reached", async () => {
    const down = createCerbosAuthorizer({ url: "http://127.0.0.1:9", timeoutMs: 500 });
    await expect(down.rooms(amira, ROOMS)).rejects.toBeInstanceOf(AuthzUnavailable);
  });
});
