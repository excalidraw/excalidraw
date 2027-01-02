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

const isBlood = window.location.search === "?blood";
// also when the graphics card is only software, which is all CI has
window.EXCALIDRAW_BLOOD_DEBUG = isBlood;
window.EXCALIDRAW_ASSET_PATH = `${window.location.origin}/`;
window.restoreElements = restoreElements;
window.compare = compare;

createRoot(document.getElementById("root")!).render(
  <Excalidraw
    initialData={{ appState: { gpuRenderingEnabled: isBlood } }}
    onExcalidrawAPI={(api) => {
      window.editor = api;
    }}
  />,
);
