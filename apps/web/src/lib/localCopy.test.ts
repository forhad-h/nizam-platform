import { describe, expect, it } from "vitest";
import { localCopyName } from "./localCopy";

describe("local copies", () => {
  it("are kept per operator and document", () => {
    expect(localCopyName("u1", "map-default")).toBe("nizam-map:u1:map-default");
    // A room's layers share its name and a dot, so clearing them can't touch a room that merely starts the same.
    expect(localCopyName("u1", "map-default.secret").startsWith(localCopyName("u1", "map-default."))).toBe(true);
    expect(localCopyName("u1", "map-default2").startsWith(localCopyName("u1", "map-default."))).toBe(false);
  });
});
