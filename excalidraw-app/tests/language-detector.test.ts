import { defaultLang } from "@excalidraw/excalidraw";

import {
  getPreferredLanguage,
  languageDetector,
} from "../app-language/language-detector";

describe("getPreferredLanguage", () => {
  it.each([
    { detected: ["xx-XX", "fr-FR", "de-DE"], expected: "fr-FR" },
    { detected: ["EN-gb", "fr-FR"], expected: "en" },
    { detected: "PT-pt", expected: "pt-PT" },
    { detected: "fr-CA", expected: "fr-FR" },
    { detected: "fr", expected: "fr-FR" },
    { detected: ["f", "de-DE"], expected: "de-DE" },
    { detected: ["xx-XX"], expected: defaultLang.code },
    { detected: [], expected: defaultLang.code },
    { detected: undefined, expected: defaultLang.code },
  ])("resolves $detected to $expected", ({ detected, expected }) => {
    const detect = vi
      .spyOn(languageDetector, "detect")
      .mockReturnValue(detected);
    try {
      expect(getPreferredLanguage()).toBe(expected);
    } finally {
      detect.mockRestore();
    }
  });
});
