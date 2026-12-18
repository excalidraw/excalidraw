import { LanguageList as ExcalidrawLanguageList } from "@excalidraw/excalidraw";
import React from "react";

import { useSetAtom } from "../app-jotai";

import { appLangCodeAtom } from "./language-state";

export const LanguageList = ({ style }: { style?: React.CSSProperties }) => {
  const setLangCode = useSetAtom(appLangCodeAtom);

  return (
    <ExcalidrawLanguageList style={style} onLanguageChange={setLangCode} />
  );
};
