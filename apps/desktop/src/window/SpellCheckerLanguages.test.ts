import { describe, expect, it } from "vite-plus/test";

import { resolveSpellCheckerLanguages } from "./SpellCheckerLanguages.ts";

// Chromium lists a bare "en" (the en-US dictionary) next to the regional ones.
const AVAILABLE = ["de-DE", "en", "en-AU", "en-GB", "en-US", "fr", "pt-BR", "pt-PT"];

describe("resolveSpellCheckerLanguages", () => {
  it("replaces the packaged en-US default with the OS languages in order", () => {
    expect(resolveSpellCheckerLanguages(["en-US"], ["en-GB", "pt-BR"], AVAILABLE)).toEqual([
      "en-GB",
      "pt-BR",
    ]);
  });

  it("checks Norwegian and US English by default in the Alex build", () => {
    const available = [...AVAILABLE, "nb"];
    expect(resolveSpellCheckerLanguages(["en-US"], ["en-US"], available, true)).toEqual([
      "nb",
      "en-US",
    ]);
    expect(
      resolveSpellCheckerLanguages(["en-US"], ["nb-NO", "no", "en-GB"], available, true),
    ).toEqual(["nb", "en-GB", "en-US"]);
    expect(resolveSpellCheckerLanguages(["pt-PT"], ["en-GB"], available, true)).toBeUndefined();
  });
});
