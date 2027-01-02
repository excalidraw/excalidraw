import { createRoot } from "react-dom/client";

import { Excalidraw, restoreElements } from "../../../excalidraw";

import { compare } from "./compare";

import type { ExcalidrawImperativeAPI } from "../../../excalidraw/types";

declare global {
  interface Window {
    editor: ExcalidrawImperativeAPI | null;
    restoreElements: typeof restoreElements;
    compare: typeof compare;
  }
}

if (window.location.search === "?blood") {
  window.EXCALIDRAW_BLOOD = "/blood/";
  // also when the graphics card is only software, which is all CI has
  window.EXCALIDRAW_BLOOD_DEBUG = true;
}

window.EXCALIDRAW_ASSET_PATH = `${window.location.origin}/`;
window.restoreElements = restoreElements;
window.compare = compare;

createRoot(document.getElementById("root")!).render(
  <Excalidraw
    onExcalidrawAPI={(api) => {
      window.editor = api;
    }}
  />,
);
