import { describe, expect, it } from "vitest";
import { createSseParser } from "./sse";

describe("SSE parser", () => {
  it("parses events split across chunks and skips comments", () => {
    const parse = createSseParser();
    expect(parse("event: tracks\ndata: {\"a\"")).toEqual([]);
    expect(parse(":1}\n\n: keep-alive\n\nevent: expired\r\ndata: {}\r\n\r\n")).toEqual([
      { event: "tracks", data: '{"a":1}' },
      { event: "expired", data: "{}" },
    ]);
  });

  it("joins multi-line data and defaults the event name", () => {
    const parse = createSseParser();
    expect(parse("data: one\ndata: two\n\n")).toEqual([{ event: "message", data: "one\ntwo" }]);
  });
});
