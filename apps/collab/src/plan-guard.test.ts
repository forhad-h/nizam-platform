import { addCoa, listCoas, removeCoa, setCoaSummary, updateCoa } from "@nizam/core";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { diffUpdate } from "./guard";
import { applyPlanCorrections, reviewPlans } from "./plan-guard";

const amira = { id: "user-amira", name: "Amira Haddad" };
const bilal = { id: "user-bilal", name: "Bilal Qureshi" };
const drawer = { read: true, draw: true, admin: false };
const admin = { read: true, draw: true, admin: true };

/** The server's copy and an operator's copy of one map, in sync. */
function pair() {
  const server = new Y.Doc();
  const client = new Y.Doc();
  return { server, client, sync: () => Y.applyUpdate(client, Y.encodeStateAsUpdate(server)) };
}

/** Applies what `change` does on the client to the server, as the map server would: review, apply, put back. */
async function send(server: Y.Doc, client: Y.Doc, change: () => void, author = bilal, access = drawer, locked: ReadonlySet<string> = new Set(), failLookup = false) {
  const sv = Y.encodeStateVector(server);
  change();
  const update = Y.encodeStateAsUpdate(client, sv);
  const corrections = await reviewPlans(diffUpdate(server, update), author, access, async () => {
    if (failLookup) throw new Error("database unavailable");
    return locked;
  });
  Y.applyUpdate(server, update);
  return applyPlanCorrections(server, corrections, "policy");
}

describe("who may change which plan", () => {
  it("stamps a new plan with the operator who wrote it", async () => {
    const { server, client } = pair();
    await send(server, client, () => addCoa(client, { id: "p1", title: "Screen", createdBy: "Someone Else", createdById: "user-x" }));
    expect(listCoas(server)[0]).toMatchObject({ createdBy: "Bilal Qureshi", createdById: "user-bilal" });
  });

  it("lets anyone who may draw edit a draft, but not change who wrote it", async () => {
    const { server, client, sync } = pair();
    addCoa(server, { id: "p1", title: "Screen", createdBy: amira.name, createdById: amira.id });
    sync();
    expect(await send(server, client, () => updateCoa(client, "p1", { title: "Screen the strait" }))).toBe(0);
    expect(listCoas(server)[0]!.title).toBe("Screen the strait");
    await send(server, client, () => client.getMap("coas").set("p1", { ...(client.getMap("coas").get("p1") as object), createdBy: bilal.name, createdById: bilal.id }));
    expect(listCoas(server)[0]).toMatchObject({ createdBy: amira.name, createdById: amira.id });
  });

  it("puts back any change to a plan under review or approved, its summary included", async () => {
    const { server, client, sync } = pair();
    addCoa(server, { id: "p1", title: "Screen", createdBy: amira.name, createdById: amira.id });
    setCoaSummary(server, "p1", "Two pairs hold the north.");
    sync();
    const locked = new Set(["p1"]);
    const applied = await send(server, client, () => {
      updateCoa(client, "p1", { title: "Changed" });
      setCoaSummary(client, "p1", "Everyone goes south.");
    }, amira, admin, locked);
    expect(applied).toBe(2);
    expect(listCoas(server)[0]).toMatchObject({ title: "Screen", summary: "Two pairs hold the north." });
    // Even its author and a supervisor can't delete it while it's locked.
    await send(server, client, () => removeCoa(client, "p1"), amira, admin, locked);
    expect(listCoas(server).map((c) => [c.title, c.summary])).toEqual([["Screen", "Two pairs hold the north."]]);
  });

  it("lets only the author or a supervisor delete a plan", async () => {
    const { server, client, sync } = pair();
    addCoa(server, { id: "p1", title: "Amira's", createdBy: amira.name, createdById: amira.id });
    setCoaSummary(server, "p1", "Hers.");
    sync();
    await send(server, client, () => removeCoa(client, "p1"), bilal, drawer);
    expect(listCoas(server).map((c) => [c.title, c.summary])).toEqual([["Amira's", "Hers."]]);
    Y.applyUpdate(client, Y.encodeStateAsUpdate(server));
    await send(server, client, () => removeCoa(client, "p1"), bilal, admin);
    expect(listCoas(server)).toEqual([]);
  });

  it("treats every existing plan as locked when the decisions can't be read", async () => {
    const { server, client, sync } = pair();
    addCoa(server, { id: "p1", title: "Screen", createdBy: amira.name, createdById: amira.id });
    sync();
    await send(server, client, () => updateCoa(client, "p1", { title: "Changed" }), amira, admin, new Set(), true);
    expect(listCoas(server)[0]!.title).toBe("Screen");
    // A new plan doesn't need the decisions, so it still goes in.
    await send(server, client, () => addCoa(client, { id: "p2", title: "New", createdBy: amira.name, createdById: amira.id }), amira, admin, new Set(), true);
    expect(listCoas(server).map((c) => c.title)).toEqual(["Screen", "New"]);
  });

  it("doesn't look up decisions for changes that touch no plan", async () => {
    const { server, client } = pair();
    let asked = 0;
    const sv = Y.encodeStateVector(server);
    client.getMap("annotations").set("a1", { id: "a1" });
    const corrections = await reviewPlans(diffUpdate(server, Y.encodeStateAsUpdate(client, sv)), amira, drawer, async () => {
      asked += 1;
      return new Set();
    });
    expect(corrections).toEqual([]);
    expect(asked).toBe(0);
  });
});
