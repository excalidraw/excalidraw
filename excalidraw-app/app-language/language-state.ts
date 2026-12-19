import { useEffect } from "react";

import { defaultLang, languages } from "@excalidraw/excalidraw";

import { atom, useAtom } from "../app-jotai";

import { getPreferredLanguage, languageDetector } from "./language-detector";

export const appLangCodeAtom = atom(getPreferredLanguage());

export const useAppLangCode = () => {
  const [langCode, setLangCode] = useAtom(appLangCodeAtom);

  useEffect(() => {
    languageDetector.cacheUserLanguage(langCode);

    // the page is in the editor's language (the editor itself only sets it
    // on its own container)
    const lang = languages.find((lang) => lang.code === langCode);
    document.documentElement.dir = lang?.rtl ? "rtl" : "ltr";
    document.documentElement.lang = lang?.code ?? defaultLang.code;
  }, [langCode]);

  return [langCode, setLangCode] as const;
};
