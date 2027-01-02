import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { getVisibleSceneBounds } from "@excalidraw/element";
import { useCallback, useEffect, useRef, useState } from "react";

import type { SceneBounds } from "@excalidraw/element";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { appJotaiStore } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";
import { collabAPIAtom, isCollaboratingAtom } from "../collab/Collab";
import { isCollaborationLink } from "../data";

import {
  DEFAULT_KIDS_TOOL,
  KIDS_COLORS,
  KIDS_STYLE_KEYS,
} from "./kidsModeConfig";
import {
  isValidKidsPage,
  kidsPageAtom,
  receivedKidsModeAtom,
} from "./kidsModeSession";

import type {
  KidsColor,
  KidsHand,
  KidsStyle,
  KidsTool,
} from "./kidsModeConfig";

/** stored while kids mode is on, so that it survives a reload */
type StoredKidsMode = {
  previousStyle: Partial<KidsStyle>;
  /** what the screen showed when kids mode was turned on */
  page: SceneBounds | null;
  /**
   * The shared board (the hash of its link) where someone else turned kids
   * mode on. It ends with it. `null` when the user turned it on.
   */
  room: string | null;
};

const getCurrentRoom = () =>
  isCollaborationLink(window.location.href) ? window.location.hash : null;

const loadKidsMode = (): StoredKidsMode | null => {
  try {
    const stored = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE) || "null",
    );
    if (stored?.room && stored.room !== getCurrentRoom()) {
      // it was for a shared board, and this is another one
      saveKidsMode(null);
      return null;
    }
    return stored
      ? {
          previousStyle: stored.previousStyle ?? {},
          page: isValidKidsPage(stored.page) ? stored.page : null,
          room: stored.room ?? null,
        }
      : null;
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

// Stored apart from the mode, as it stays after leaving it: someone else in a
// shared session can turn kids mode on, which doesn't ask for the hand.
const loadHand = (): KidsHand => {
  try {
    return localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE_HAND) ===
      "left"
      ? "left"
      : "right";
  } catch (error: any) {
    console.error(error);
    return "right";
  }
};

const saveHand = (hand: KidsHand) => {
  try {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE_HAND, hand);
  } catch (error: any) {
    console.error(error);
  }
};

export const useKidsMode = (excalidrawAPI: ExcalidrawImperativeAPI | null) => {
  const [kidsMode, setKidsMode] = useState(loadKidsMode);
  /** not after a reload */
  const [justStarted, setJustStarted] = useState(false);
  const [hand, setHand] = useState(loadHand);
  const [tool, setTool] = useState<KidsTool>(DEFAULT_KIDS_TOOL);
  const [color, setColor] = useState<KidsColor>(KIDS_COLORS[0].value);
  const styleToRestoreRef = useRef<Partial<KidsStyle> | null>(null);

  /** the room this user left kids mode in */
  const leftInRoomRef = useRef<string | null>(null);

  const start = useCallback(
    (sharedPage?: SceneBounds) => {
      if (!excalidrawAPI) {
        return;
      }
      const appState = excalidrawAPI.getAppState();
      const next: StoredKidsMode = {
        previousStyle: Object.fromEntries(
          KIDS_STYLE_KEYS.map((key) => [key, appState[key]]),
        ),
        page: sharedPage ?? getVisibleSceneBounds(appState),
        room: sharedPage ? getCurrentRoom() : null,
      };
      // following someone would move the page
      appJotaiStore.get(collabAPIAtom)?.setUserToFollow(null);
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
      setTool(DEFAULT_KIDS_TOOL);
      setColor(KIDS_COLORS[0].value);
      setJustStarted(true);
      setKidsMode(next);
      return next.page;
    },
    [excalidrawAPI],
  );

  const enter = useCallback(
    (hand: KidsHand) => {
      saveHand(hand);
      setHand(hand);
      const page = start();
      if (page) {
        appJotaiStore.get(collabAPIAtom)?.shareKidsMode(page);
      }
    },
    [start],
  );

  const exit = useCallback(() => {
    styleToRestoreRef.current = kidsMode?.previousStyle ?? null;
    leftInRoomRef.current =
      appJotaiStore.get(collabAPIAtom)?.getActiveRoomLink() ?? null;
    saveKidsMode(null);
    setKidsMode(null);
  }, [kidsMode]);

  const enabled = kidsMode !== null;
  const page = kidsMode?.page ?? null;

  useEffect(() => {
    appJotaiStore.set(kidsPageAtom, page);
  }, [page]);

  // the shared board that kids mode came with was left
  const isFromRoom = !!kidsMode?.room;
  useEffect(() => {
    if (!isFromRoom) {
      return;
    }
    // only the change matters: on load, the session hasn't started yet
    let wasCollaborating = appJotaiStore.get(isCollaboratingAtom);
    return appJotaiStore.sub(isCollaboratingAtom, () => {
      const isCollaborating = appJotaiStore.get(isCollaboratingAtom);
      if (wasCollaborating && !isCollaborating) {
        exit();
      }
      wasCollaborating = isCollaborating;
    });
  }, [isFromRoom, exit]);

  // someone else in the room is in kids mode
  useEffect(() => {
    const onReceived = () => {
      const received = appJotaiStore.get(receivedKidsModeAtom);
      if (!received || !excalidrawAPI) {
        return;
      }
      appJotaiStore.set(receivedKidsModeAtom, null);

      const roomLink = appJotaiStore.get(collabAPIAtom)?.getActiveRoomLink();
      if (received.onJoin && roomLink && roomLink === leftInRoomRef.current) {
        // A connection that comes back joins the room again: that's no reason
        // to bring back an adult who left kids mode.
        return;
      }
      if (enabled) {
        // keep the tool and color, and draw on the same page
        setKidsMode((prev) => {
          const next = prev && { ...prev, page: received.page };
          saveKidsMode(next);
          return next;
        });
      } else {
        start(received.page);
      }
    };
    onReceived();
    return appJotaiStore.sub(receivedKidsModeAtom, onReceived);
  }, [excalidrawAPI, enabled, start]);

  // Runs once the editor has left kids mode: before that, it refuses other
  // tools and <KidsModeUI> would put its own style back.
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

  return {
    enabled,
    justStarted,
    page,
    hand,
    enter,
    exit,
    tool,
    setTool,
    color,
    setColor,
  };
};
