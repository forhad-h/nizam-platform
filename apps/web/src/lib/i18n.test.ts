import { describe, expect, it } from "vitest";
import { dirOf, timeAgo, translate, untranslated } from "./messages";

describe("languages", () => {
  it("fills placeholders, lays Arabic out right to left, and falls back to English", () => {
    expect(translate("en", "section.alerts", { count: 3 })).toBe("Alerts (3)");
    expect(translate("ar", "section.alerts", { count: 3 })).toBe("التنبيهات (3)");
    expect(dirOf("ar")).toBe("rtl");
    expect(dirOf("en")).toBe("ltr");
    expect(untranslated("ar")).toEqual([]);
  });
});

describe("times in the operator's language", () => {
  it("keeps the short English form and uses the locale's wording otherwise", () => {
    expect(timeAgo("en", 12_000)).toBe("12s ago");
    expect(timeAgo("en", 180_000)).toBe("3m ago");
    expect(timeAgo("ar", 180_000)).not.toContain("ago");
    expect(translate("ar", "alerts.entered", { track: "UAL1", geofence: "Port" })).toBe("UAL1 دخلت Port");
  });
});
