import { CODES, GRID_STYLE } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { GridStyle } from "@excalidraw/common";

import {
  gridDotsIcon,
  gridIcon,
  gridIsometricIcon,
  gridRuledIcon,
} from "../components/icons";

import { isAltShortcut, isGridSettingDisabled } from "./gridActionUtils";
import { register } from "./register";

import type { TranslationKeys } from "../i18n";
import type { ActionName } from "./types";

/** the styles' names, short (e.g. "Lines") */
export const GRID_STYLE_LABELS: Record<GridStyle, TranslationKeys> = {
  [GRID_STYLE.lines]: "labels.gridStyleLines",
  [GRID_STYLE.dots]: "labels.gridStyleDots",
  [GRID_STYLE.ruled]: "labels.gridStyleRuled",
  [GRID_STYLE.isometric]: "labels.gridStyleIsometric",
};

export const GRID_STYLE_ICONS: Record<GridStyle, React.ReactNode> = {
  [GRID_STYLE.lines]: gridIcon,
  [GRID_STYLE.dots]: gridDotsIcon,
  [GRID_STYLE.ruled]: gridRuledIcon,
  [GRID_STYLE.isometric]: gridIsometricIcon,
};

/** one action per style, so that each can have its command (and shortcut) */
const createGridStyleAction = <T extends ActionName>(
  name: T,
  gridStyle: GridStyle,
  label: TranslationKeys,
  /** Alt + this key */
  code: string,
) =>
  register({
    name,
    label,
    icon: GRID_STYLE_ICONS[gridStyle],
    keywords: ["grid", "style", gridStyle],
    viewMode: true,
    trackEvent: { category: "canvas", action: `gridStyle (${gridStyle})` },
    perform(elements, appState, _, app) {
      if (isGridSettingDisabled(app)) {
        return false;
      }
      return {
        appState: { ...appState, gridStyle },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    },
    checked: (appState) => appState.gridStyle === gridStyle,
    disabled: isGridSettingDisabled,
    keyTest: (event) => isAltShortcut(event, code),
  });

export const actionGridStyleLines = createGridStyleAction(
  "gridStyleLines",
  GRID_STYLE.lines,
  "labels.gridStyleLinesCommand",
  CODES.ONE,
);
export const actionGridStyleDots = createGridStyleAction(
  "gridStyleDots",
  GRID_STYLE.dots,
  "labels.gridStyleDotsCommand",
  CODES.TWO,
);
export const actionGridStyleRuled = createGridStyleAction(
  "gridStyleRuled",
  GRID_STYLE.ruled,
  "labels.gridStyleRuledCommand",
  CODES.THREE,
);
export const actionGridStyleIsometric = createGridStyleAction(
  "gridStyleIsometric",
  GRID_STYLE.isometric,
  "labels.gridStyleIsometricCommand",
  CODES.FOUR,
);

export const GRID_STYLE_ACTIONS = {
  [GRID_STYLE.lines]: actionGridStyleLines,
  [GRID_STYLE.dots]: actionGridStyleDots,
  [GRID_STYLE.ruled]: actionGridStyleRuled,
  [GRID_STYLE.isometric]: actionGridStyleIsometric,
} as const;
