import { describe, expect, it } from "vitest";
import { dirOf, translate, untranslated } from "./messages";

describe("languages", () => {
  it("fills placeholders, lays Arabic out right to left, and falls back to English", () => {
    expect(translate("en", "section.alerts", { count: 3 })).toBe("Alerts (3)");
    expect(translate("ar", "section.alerts", { count: 3 })).toBe("التنبيهات (3)");
    expect(dirOf("ar")).toBe("rtl");
    expect(dirOf("en")).toBe("ltr");
    expect(untranslated("ar")).toEqual([]);
  });
});
