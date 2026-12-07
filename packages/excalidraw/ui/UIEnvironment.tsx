import React, { useContext } from "react";

import { THEME, createUserAgentDescriptor } from "@excalidraw/common";

import type { EditorInterface } from "@excalidraw/common";

/**
 * What the UI primitives need to know about the environment they're rendered
 * in. Provided by the editor; primitives never reach into the editor itself.
 */
export type UIEnvironment = {
  /** the editor's root element — portals and measurements are scoped to it */
  container: HTMLDivElement | null;
  /** form factor, touch & orientation detection, … */
  editorInterface: EditorInterface;
  theme: typeof THEME.LIGHT | typeof THEME.DARK;
};

const defaultUIEnvironment: UIEnvironment = {
  container: null,
  editorInterface: {
    formFactor: "desktop",
    desktopUIMode: "full",
    userAgent: createUserAgentDescriptor(
      typeof navigator !== "undefined" ? navigator.userAgent : "",
    ),
    isTouchScreen: false,
    canFitSidebar: false,
    isLandscape: true,
  },
  theme: THEME.LIGHT,
};

export const UIEnvironmentContext =
  React.createContext<UIEnvironment>(defaultUIEnvironment);
UIEnvironmentContext.displayName = "UIEnvironmentContext";

export const useUIEnvironment = () => useContext(UIEnvironmentContext);
