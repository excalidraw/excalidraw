import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { STORAGE_KEYS } from "../app_constants";

import { KIDS_COLORS, KIDS_STYLE_KEYS } from "./kidsConfig";

import type { KidsColor, KidsStyle, KidsTool } from "./kidsConfig";

/** stored while kids mode is on, so that it survives a reload */
type StoredKidsMode = { previousStyle: Partial<KidsStyle> };

const loadKidsMode = (): StoredKidsMode | null => {
  try {
    const stored = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE) || "null",
    );
    return stored ? { previousStyle: stored.previousStyle ?? {} } : null;
  } catch (error: any) {
    console.error(error);
    return null;
  }
};

const saveKidsMode = (value: StoredKidsMode | null) => {
  try {
    if (value) {
      localStorage.setItem(
        STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE,
        JSON.stringify(value),
      );
    } else {
      localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE);
    }
  } catch (error: any) {
    console.error(error);
  }
};

export const useKidsMode = (excalidrawAPI: ExcalidrawImperativeAPI | null) => {
  const [kidsMode, setKidsMode] = useState(loadKidsMode);
  const [tool, setTool] = useState<KidsTool>("freedraw");
  const [color, setColor] = useState<KidsColor>(KIDS_COLORS[0].value);
  const styleToRestoreRef = useRef<Partial<KidsStyle> | null>(null);

  const enter = useCallback(() => {
    if (!excalidrawAPI) {
      return;
    }
    const appState = excalidrawAPI.getAppState();
    const next: StoredKidsMode = {
      previousStyle: Object.fromEntries(
        KIDS_STYLE_KEYS.map((key) => [key, appState[key]]),
      ),
    };
    excalidrawAPI.selection.clear();
    excalidrawAPI.updateScene({
      appState: {
        openMenu: null,
        openPopup: null,
        openSidebar: null,
        openDialog: null,
        // kids mode has no buttons to turn these off
        viewModeEnabled: false,
        penMode: false,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    saveKidsMode(next);
    setTool("freedraw");
    setColor(KIDS_COLORS[0].value);
    setKidsMode(next);
  }, [excalidrawAPI]);

  const exit = useCallback(() => {
    styleToRestoreRef.current = kidsMode?.previousStyle ?? null;
    saveKidsMode(null);
    setKidsMode(null);
  }, [kidsMode]);

  const enabled = kidsMode !== null;

  // Runs once the editor has left kids mode: before that, it refuses other
  // tools and <KidsUI> would put its own style back.
  useEffect(() => {
    const previousStyle = styleToRestoreRef.current;
    if (enabled || !previousStyle || !excalidrawAPI) {
      return;
    }
    styleToRestoreRef.current = null;
    excalidrawAPI.updateScene({
      // a stored style may lack some keys, which then stay as they are
      appState: previousStyle as KidsStyle,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    excalidrawAPI.setActiveTool({ type: "selection" });
  }, [enabled, excalidrawAPI]);

  return { enabled, enter, exit, tool, setTool, color, setColor };
};
