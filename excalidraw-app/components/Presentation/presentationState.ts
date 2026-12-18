import { useEffect, useState } from "react";

import type {
  ExcalidrawElement,
  ExcalidrawFrameLikeElement,
  NonDeleted,
} from "@excalidraw/element/types";
import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

import { appJotaiStore, atom } from "../../app-jotai";

import {
  getFramePresentationData,
  getOrderedSlideFrames,
  getPresentationRestoreSidebar,
  getSlideChildCounts,
} from "./presentationUtils";

export interface PreviousEditorState {
  zenModeEnabled: boolean;
  viewModeEnabled: boolean;
  openSidebar: AppState["openSidebar"];
}

export interface PresentationState {
  isPresenting: boolean;
  activeSlideId: string | null;
  showSpeakerNotes: boolean;
  previousEditorState: PreviousEditorState | null;
}

export const INITIAL_PRESENTATION_STATE: PresentationState = {
  isPresenting: false,
  activeSlideId: null,
  showSpeakerNotes: false,
  previousEditorState: null,
};

export const presentationStateAtom = atom<PresentationState>(
  INITIAL_PRESENTATION_STATE,
);

const PRESENTER_VIEWPORT_OFFSETS = {
  top: 48,
  right: 40,
  bottom: 80,
  left: 40,
} as const;

export const focusSlideInEditor = (
  excalidrawAPI: ExcalidrawImperativeAPI,
  frame: ExcalidrawFrameLikeElement,
  animation = true,
) => {
  excalidrawAPI.setViewport({
    target: frame,
    fit: "scale-down",
    animation,
    offsets: { ui: true },
  });
};

export const focusSlideInPresenter = (
  excalidrawAPI: ExcalidrawImperativeAPI,
  frame: ExcalidrawFrameLikeElement,
  animation = true,
) => {
  excalidrawAPI.setViewport({
    target: frame,
    fit: "contain",
    animation,
    offsets: PRESENTER_VIEWPORT_OFFSETS,
    lock: { scroll: true, zoom: true },
  });
};

export const startPresentation = (
  excalidrawAPI: ExcalidrawImperativeAPI,
  targetSlideId?: string | null,
  fullscreenElement?: HTMLElement | null,
): boolean => {
  const frames = getOrderedSlideFrames(excalidrawAPI.getSceneElements());
  if (frames.length === 0) {
    return false;
  }

  const currentState = appJotaiStore.get(presentationStateAtom);
  const desiredId = targetSlideId ?? currentState.activeSlideId;
  const targetFrame =
    (desiredId && frames.find((frame) => frame.id === desiredId)) || frames[0];

  const appState = excalidrawAPI.getAppState();
  const previousEditorState: PreviousEditorState =
    currentState.previousEditorState ?? {
      zenModeEnabled: appState.zenModeEnabled,
      viewModeEnabled: appState.viewModeEnabled,
      openSidebar: appState.openSidebar,
    };

  appJotaiStore.set(presentationStateAtom, {
    isPresenting: true,
    activeSlideId: targetFrame.id,
    showSpeakerNotes: currentState.showSpeakerNotes,
    previousEditorState,
  });

  excalidrawAPI.updateScene({
    appState: {
      zenModeEnabled: true,
      viewModeEnabled: true,
      openSidebar: null,
      selectedElementIds: {},
    },
  });

  if (
    fullscreenElement &&
    !fullscreenElement.ownerDocument.fullscreenElement &&
    typeof fullscreenElement.requestFullscreen === "function"
  ) {
    Promise.resolve(fullscreenElement.requestFullscreen()).catch(() => {});
  }

  focusSlideInPresenter(excalidrawAPI, targetFrame, true);
  return true;
};

export const exitPresentation = (
  excalidrawAPI: ExcalidrawImperativeAPI,
  ownerDocument?: Document | null,
) => {
  const currentState = appJotaiStore.get(presentationStateAtom);
  if (!currentState.isPresenting) {
    return;
  }

  const { previousEditorState, activeSlideId } = currentState;

  appJotaiStore.set(presentationStateAtom, {
    isPresenting: false,
    activeSlideId,
    showSpeakerNotes: false,
    previousEditorState: null,
  });

  if (
    ownerDocument?.fullscreenElement &&
    typeof ownerDocument.exitFullscreen === "function"
  ) {
    Promise.resolve(ownerDocument.exitFullscreen()).catch(() => {});
  }

  excalidrawAPI.updateScene({
    appState: {
      zenModeEnabled: previousEditorState?.zenModeEnabled ?? false,
      viewModeEnabled: previousEditorState?.viewModeEnabled ?? false,
      openSidebar: getPresentationRestoreSidebar(
        previousEditorState?.openSidebar ?? null,
      ),
      scrollConstraints: null,
    },
  });

  if (activeSlideId) {
    const activeFrame = getOrderedSlideFrames(
      excalidrawAPI.getSceneElements(),
    ).find((frame) => frame.id === activeSlideId);
    if (activeFrame) {
      focusSlideInEditor(excalidrawAPI, activeFrame, false);
    }
  }
};

const buildSlidesSignature = (
  frames: readonly NonDeleted<ExcalidrawFrameLikeElement>[],
  childCounts: ReadonlyMap<string, number>,
): string =>
  frames
    .map((frame) => {
      const { order, notes } = getFramePresentationData(frame);
      return [
        frame.id,
        frame.versionNonce,
        frame.name ?? "",
        order ?? "",
        notes ?? "",
        childCounts.get(frame.id) ?? 0,
      ].join(":");
    })
    .join("|");

export interface SceneSlidesSnapshot {
  frames: NonDeleted<ExcalidrawFrameLikeElement>[];
  childCounts: Map<string, number>;
}

export const useSceneSlides = (
  excalidrawAPI: ExcalidrawImperativeAPI | null,
): SceneSlidesSnapshot => {
  const [snapshot, setSnapshot] = useState<SceneSlidesSnapshot>(() => {
    if (!excalidrawAPI || excalidrawAPI.isDestroyed) {
      return { frames: [], childCounts: new Map() };
    }
    const elements = excalidrawAPI.getSceneElements();
    return {
      frames: getOrderedSlideFrames(elements),
      childCounts: getSlideChildCounts(elements),
    };
  });

  useEffect(() => {
    if (!excalidrawAPI || excalidrawAPI.isDestroyed) {
      setSnapshot({ frames: [], childCounts: new Map() });
      return;
    }

    let lastSignature = "";

    const syncFromElements = (elements: readonly ExcalidrawElement[]) => {
      const nextFrames = getOrderedSlideFrames(elements);
      const nextCounts = getSlideChildCounts(elements);
      const nextSignature = buildSlidesSignature(nextFrames, nextCounts);
      if (nextSignature !== lastSignature) {
        lastSignature = nextSignature;
        setSnapshot({ frames: nextFrames, childCounts: nextCounts });
      }
    };

    syncFromElements(excalidrawAPI.getSceneElements());
    return excalidrawAPI.onChange((elements) => {
      syncFromElements(elements);
    });
  }, [excalidrawAPI]);

  return snapshot;
};
