import { describe, expect, it } from "vitest";
import { CATEGORIES, LANGUAGES } from "../src/categories";
import { categorize, normalize } from "../src/categorizer";

const noOverrides = new Map<string, string>();

describe("normalize", () => {
  it("lowercases and trims", () => {
    expect(normalize("  Whole Milk  ")).toBe("whole milk");
  });
  it("collapses whitespace", () => {
    expect(normalize("red   bell    pepper")).toBe("red bell pepper");
  });
  it("naively singularizes the last word", () => {
    expect(normalize("tomatoes")).toBe("tomato");
    expect(normalize("apples")).toBe("apple");
    expect(normalize("berries")).toBe("berry");
    expect(normalize("dishes")).toBe("dish");
  });
  it("does not mangle short or already-singular words", () => {
    expect(normalize("gas")).toBe("gas");
    expect(normalize("milk")).toBe("milk");
  });
});

describe("categorize (keyword matching)", () => {
  it("matches a substring keyword", () => {
    expect(categorize("organic whole milk", noOverrides)).toBe("Dairy & Eggs");
  });
  it("categorizes produce", () => {
    expect(categorize("Bananas", noOverrides)).toBe("Produce");
    expect(categorize("baby spinach", noOverrides)).toBe("Produce");
  });
  it("categorizes meat & seafood", () => {
    expect(categorize("chicken breast", noOverrides)).toBe("Meat & Seafood");
    expect(categorize("salmon fillet", noOverrides)).toBe("Meat & Seafood");
  });
  it("prefers the more specific (longer) keyword", () => {
    // "ice cream" (Frozen) must win over "ice" (Frozen) and "cream" (Dairy)
    expect(categorize("vanilla ice cream", noOverrides)).toBe("Frozen");
    // "frozen pizza" beats generic
    expect(categorize("frozen pizza", noOverrides)).toBe("Frozen");
  });
  it("falls back to Other for unknown items", () => {
    expect(categorize("xyzzy widget", noOverrides)).toBe("Other");
  });
  it("categorizes whole grains", () => {
    expect(categorize("quinoa", noOverrides)).toBe("Pantry & Baking");
    expect(categorize("millet", noOverrides)).toBe("Pantry & Baking");
  });
  it("longer keyword wins over a shorter substring of another category", () => {
    // "pepperoni" must beat "pepper" (Produce); "hot chocolate" beats
    // "chocolate" (Snacks); "cough syrup" beats "syrup" (Pantry)
    expect(categorize("pepperoni", noOverrides)).toBe("Meat & Seafood");
    expect(categorize("hot chocolate", noOverrides)).toBe("Beverages");
    expect(categorize("cough syrup", noOverrides)).toBe("Personal Care");
  });
});

describe("categorize (German language pack)", () => {
  it("matches German grocery keywords to the canonical (English) category", () => {
    expect(categorize("Vollmilch", noOverrides, "de")).toBe("Dairy & Eggs");
    expect(categorize("Bananen", noOverrides, "de")).toBe("Produce");
    expect(categorize("Hähnchenbrust", noOverrides, "de")).toBe(
      "Meat & Seafood",
    );
    expect(categorize("Brötchen", noOverrides, "de")).toBe("Bakery");
    expect(categorize("Mineralwasser", noOverrides, "de")).toBe("Beverages");
    expect(categorize("Spülmittel", noOverrides, "de")).toBe("Household");
  });
  it("falls back to Other for unknown German items", () => {
    expect(categorize("Quxbar", noOverrides, "de")).toBe("Other");
  });
  it("categorizes German whole grains (Hirse, Quinoa)", () => {
    expect(categorize("Hirse", noOverrides, "de")).toBe("Pantry & Baking");
    expect(categorize("Quinoa", noOverrides, "de")).toBe("Pantry & Baking");
  });
  it("German compound keywords beat a shorter cross-category substring", () => {
    // "kokosmilch" must beat "milch" (Dairy); "kürbiskerne" beats "kürbis"
    // (Produce); "ahornsirup" beats "sirup" (Beverages); "milchshake" → drink
    expect(categorize("Kokosmilch", noOverrides, "de")).toBe("Pantry & Baking");
    expect(categorize("Kürbiskerne", noOverrides, "de")).toBe(
      "Pantry & Baking",
    );
    expect(categorize("Ahornsirup", noOverrides, "de")).toBe("Pantry & Baking");
    expect(categorize("Erdnussbutter", noOverrides, "de")).toBe(
      "Pantry & Baking",
    );
    expect(categorize("Milchshake", noOverrides, "de")).toBe("Beverages");
  });
  it("an override (shared, language-neutral key) still wins in German", () => {
    const overrides = new Map<string, string>([["vollmilch", "Beverages"]]);
    expect(categorize("Vollmilch", overrides, "de")).toBe("Beverages");
  });
});

describe("categorize (override precedence)", () => {
  it("an override beats keyword matching", () => {
    const overrides = new Map<string, string>([["milk", "Beverages"]]);
    // 'milk' would normally be Dairy & Eggs
    expect(categorize("milk", overrides)).toBe("Beverages");
  });
  it("override is keyed by normalized name (plural/case insensitive)", () => {
    const overrides = new Map<string, string>([["tomato", "Pantry & Baking"]]);
    expect(categorize("Tomatoes", overrides)).toBe("Pantry & Baking");
  });
});

// Open bug: normalize() strips the plural "s" from what people type but not from
// these keywords, so they never match and "Chips" lands in Other in German.
// Remove words here once they work; don't add new ones.
// prettier-ignore
const NEVER_MATCH: Record<string, string[]> = {
  en: ["ribs", "molasses", "nachos", "matches", "eye drops", "contact lens"],
  de: [
    "ananas", "keks", "gehacktes", "gans", "lachs", "räucherlachs", "matjes",
    "pommes", "cornflakes", "pils", "schnaps", "chips", "tortilla chips",
    "nachos",
  ],
};

describe.each(Object.keys(LANGUAGES))("keyword table: %s", (lang) => {
  const pack = LANGUAGES[lang];
  const entries = CATEGORIES.flatMap((c) => pack[c].map((k) => [k, c]));

  it("sorts every keyword into the aisle it is listed under", () => {
    // fails for a keyword that another aisle also lists, that normalize()
    // rewrites, or that contains a longer keyword from another aisle
    const wrong = entries
      .filter(([word, aisle]) => categorize(word, noOverrides, lang) !== aisle)
      .map(([word]) => word);
    expect(entries.length).toBeGreaterThan(300);
    expect(wrong).toEqual(NEVER_MATCH[lang]);
  });

  it("has keywords for every aisle except Other", () => {
    const empty = CATEGORIES.filter((c) => pack[c].length === 0);
    expect(empty.filter((c) => c !== "Other")).toEqual([]);
  });
});

it("an unknown language falls back to the English keywords", () => {
  expect(categorize("Milk", noOverrides, "fr")).toBe("Dairy & Eggs");
});
