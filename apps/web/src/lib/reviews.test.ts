import { describe, expect, it } from "vitest";
import { recordOutline, reviewMarkdown } from "./reviews";

describe("review outline", () => {
  const events = [
    { at: 1_000, kind: "alert" as const, severity: "warning", text: "SYN1 entered Box", classification: "UNCLASSIFIED" as const },
    { at: 2_000, kind: "anomaly" as const, severity: "critical", text: "SYN2: went dark", classification: "SECRET" as const },
    { at: 3_000, kind: "decision" as const, severity: "info", text: 'amira approved "Screen"', classification: "UNCLASSIFIED" as const },
    { at: 9_000, kind: "alert" as const, severity: "info", text: "outside the period", classification: "UNCLASSIFIED" as const },
  ];

  it("lists the period's events the room may hold, and counts what it leaves out", () => {
    const text = recordOutline(events, "UNCLASSIFIED", 0, 5_000);
    expect(text).toContain("1 alerts, 0 anomalies, 1 decisions on plans.");
    expect(text).toContain("Alert (warning): SYN1 entered Box");
    expect(text).toContain('Decision (info): amira approved "Screen"');
    expect(text).not.toContain("went dark");
    expect(text).not.toContain("outside the period");
    expect(text).toContain("(1 entries labelled above this room's");
  });

  it("keeps everything in a room labelled high enough, and says when nothing happened", () => {
    expect(recordOutline(events, "SECRET", 0, 5_000)).toContain("went dark");
    expect(recordOutline([], "UNCLASSIFIED", 0, 1)).toContain("Nothing was recorded in this period.");
  });

  it("writes a review as Markdown", () => {
    const md = reviewMarkdown({ id: "r", title: "Night shift", from: 0, to: 1, createdBy: "Amira", createdAt: 0, updatedAt: 0, notes: "Went well." }, "default", "UNCLASSIFIED");
    expect(md.startsWith("# Night shift\n")).toBe(true);
    expect(md).toContain("Went well.");
  });
});
