// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATEGORIES } from "../src/categories";
import {
  UI,
  categoryLabel,
  getLangPref,
  resolveLang,
  setLangPref,
  t,
} from "../src/i18n";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const browserLanguage = (lang: string) =>
  vi.spyOn(navigator, "language", "get").mockReturnValue(lang);

describe("translations", () => {
  it("German has exactly the keys English has", () => {
    // t() falls back to English, so a missing key would go unnoticed
    expect(Object.keys(UI.de).sort()).toEqual(Object.keys(UI.en).sort());
  });

  it("keep the {name} placeholder", () => {
    for (const key of Object.keys(UI.en)) {
      expect(UI.de[key].includes("{name}"), key).toBe(
        UI.en[key].includes("{name}"),
      );
    }
  });

  it("cover every aisle; group names are shown as typed", () => {
    for (const aisle of CATEGORIES) {
      expect(categoryLabel(aisle, "en")).toBe(aisle);
      expect(categoryLabel(aisle, "de"), aisle).not.toBe(aisle);
    }
    expect(categoryLabel("Garage", "de")).toBe("Garage");
  });
});

describe("language choice", () => {
  it.each([
    ["de", "de"],
    ["de-AT", "de"],
    ["DE-de", "de"],
    ["en-GB", "en"],
    ["fr", "en"],
    ["", "en"],
  ])("follows the browser: %j gives %s", (browser, expected) => {
    browserLanguage(browser);
    expect(resolveLang()).toBe(expected);
  });

  it("an explicit choice beats the browser and is remembered", () => {
    browserLanguage("de");
    setLangPref("en");
    expect(getLangPref()).toBe("en");
    expect(t("done")).toBe("Done");
    setLangPref("auto");
    expect(t("done")).toBe("Fertig");
  });

  it("ignores an unknown stored value", () => {
    localStorage.setItem("grocery.lang", "xx");
    expect(getLangPref()).toBe("auto");
  });
});
