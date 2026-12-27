import { defaultLang, languages } from "@excalidraw/excalidraw";
import LanguageDetector from "i18next-browser-languagedetector";

export const languageDetector = new LanguageDetector();

languageDetector.init({
  languageUtils: {},
});

export const getPreferredLanguage = () => {
  const detected = languageDetector.detect();
  const detectedLanguages = Array.isArray(detected) ? detected : [detected];

  for (const detectedLanguage of detectedLanguages) {
    if (!detectedLanguage) {
      continue;
    }

    const code = detectedLanguage.toLowerCase();
    const base = code.split("-")[0];
    const match =
      languages.find((lang) => lang.code.toLowerCase() === code) ??
      languages.find((lang) => lang.code.toLowerCase().split("-")[0] === base);

    if (match) {
      return match.code;
    }
  }

  return defaultLang.code;
};
