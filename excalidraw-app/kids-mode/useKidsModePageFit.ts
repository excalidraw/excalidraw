import {
  CaptureUpdateAction,
  useExcalidrawAPI,
  useExcalidrawStateValue,
  zoomToFitBounds,
} from "@excalidraw/excalidraw";
import { useEffect } from "react";

import type { SceneBounds } from "@excalidraw/element";

const isSame = (a: number, b: number) => Math.abs(a - b) < 0.01;

/**
 * Shows the whole page on any screen: when the tablet is turned, or for
 * someone who joined with a smaller one.
 */
export const useKidsModePageFit = (page: SceneBounds | null) => {
  const excalidrawAPI = useExcalidrawAPI();
  const appState = useExcalidrawStateValue([
    "scrollX",
    "scrollY",
    "zoom",
    "width",
    "height",
    "isLoading",
  ]);

  useEffect(() => {
    if (
      !excalidrawAPI ||
      !page ||
      !appState?.width ||
      !appState.height ||
      appState.isLoading
    ) {
      return;
    }
    const { scrollX, scrollY, zoom } = zoomToFitBounds({
      bounds: page,
      appState,
      fit: "contain",
    }).appState;

    if (
      !isSame(scrollX, appState.scrollX) ||
      !isSame(scrollY, appState.scrollY) ||
      !isSame(zoom.value, appState.zoom.value)
    ) {
      excalidrawAPI.updateScene({
        appState: { scrollX, scrollY, zoom },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }, [excalidrawAPI, page, appState]);
};
