import {
  COLOR_PALETTE,
  DEFAULT_ELEMENT_BACKGROUND_COLOR_INDEX,
  DEFAULT_ELEMENT_BACKGROUND_COLOR_PALETTE,
  KEYS,
  deriveStylesPanelMode,
  isTransparent,
  isWritableElement,
  matchKey,
} from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type { ColorTuple } from "@excalidraw/common";

import type { ListType, TextStyleToggleKey } from "@excalidraw/element";

import { ColorPicker } from "../components/ColorPicker/ColorPicker";
import { TextStyleToggles } from "../components/TextStyleToggles";
import {
  TextBoldIcon,
  TextHighlightIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "../components/icons";
import { textEditorStyleStateAtom, useAtomValue } from "../editor-jotai";
import {
  restoreCaretPosition,
  withCaretPositionPreservation,
} from "../hooks/useTextEditorFocus";

import { t } from "../i18n";

import { actionTextLink } from "./actionTextLink";
import { TEXT_LIST_ACTIONS } from "./actionTextLists";
import { register } from "./register";
import {
  getTextStyleToolbarState,
  hasStylableTextTarget,
} from "./textStyleState";
import { applyTextStyleAction } from "./textStyles";

import type { AppClassProperties, AppState } from "../types";
import type { Action, ActionName, PanelComponentProps } from "./types";

/**
 * A text style toggle (§10): mixed or off turns the style on (over the
 * selection while editing, else over all of every selected text), on turns
 * it off.
 */
const createToggleTextStyleAction = <Name extends ActionName>(
  name: Name,
  key: TextStyleToggleKey,
  label: string,
  extra: Pick<Action, "icon" | "PanelComponent" | "keyTest">,
) =>
  register({
    name,
    label,
    trackEvent: { category: "element" },
    predicate: (elements, appState) =>
      hasStylableTextTarget(appState, elements),
    perform: (elements, appState, _, app) =>
      applyTextStyleAction(elements, appState, app, (state) => ({
        [key]: state?.[key] === "on" ? null : true,
      })),
    ...extra,
  });

/**
 * Cmd/Ctrl + `key`, for a text to style: the selected texts and labels on
 * the canvas, or the edited text in the editor.
 */
const textStyleKeyTest =
  (key: typeof KEYS.B | typeof KEYS.I | typeof KEYS.U): Action["keyTest"] =>
  (event, appState, elements) =>
    event[KEYS.CTRL_OR_CMD] &&
    !event.shiftKey &&
    !event.altKey &&
    matchKey(event, key) &&
    hasStylableTextTarget(appState, elements);

/**
 * The four toggles and the two list toggles, rendered once (through bold's
 * `PanelComponent`). Reads the editor's style state from its atom: the
 * panels don't re-render on caret moves otherwise.
 */
const TextStylePanel = ({ appState, app, data }: PanelComponentProps) => {
  const editorStyleState = useAtomValue(textEditorStyleStateAtom);
  const state = getTextStyleToolbarState(app, editorStyleState);
  if (!state) {
    return null;
  }
  const isCompact = deriveStylesPanelMode(app.editorInterface) !== "full";
  const isEditingText = !!appState.editingTextElement;

  const runAction = (action: Action) => {
    withCaretPositionPreservation(
      () => app.actionManager.executeAction(action, "ui"),
      isCompact,
      isEditingText,
      data?.onPreventClose,
      app.ownerDocument,
    );
    // The full panel counts on the scene update a style change makes to
    // refocus the editor, but at a collapsed caret the toggle only sets
    // the typing style (no update): the focus would stay on the button,
    // and the next keys would run canvas shortcuts. Give it back here.
    if (!isCompact && isEditingText) {
      restoreCaretPosition(null, app.ownerDocument);
    }
  };

  return (
    <TextStyleToggles
      state={state}
      onToggle={(key: TextStyleToggleKey) => runAction(TEXT_STYLE_ACTIONS[key])}
      onToggleList={(type: ListType) => runAction(TEXT_LIST_ACTIONS[type])}
      // (no refocus: the link editor it opens takes the focus)
      onLink={() => app.actionManager.executeAction(actionTextLink, "ui")}
    />
  );
};

export const actionToggleTextBold = createToggleTextStyleAction(
  "toggleTextBold",
  "bold",
  "labels.textBold",
  {
    icon: TextBoldIcon,
    PanelComponent: TextStylePanel,
    keyTest: textStyleKeyTest(KEYS.B),
  },
);

export const actionToggleTextItalic = createToggleTextStyleAction(
  "toggleTextItalic",
  "italic",
  "labels.textItalic",
  { icon: TextItalicIcon, keyTest: textStyleKeyTest(KEYS.I) },
);

export const actionToggleTextUnderline = createToggleTextStyleAction(
  "toggleTextUnderline",
  "underline",
  "labels.textUnderline",
  { icon: TextUnderlineIcon, keyTest: textStyleKeyTest(KEYS.U) },
);

export const actionToggleTextStrikethrough = createToggleTextStyleAction(
  "toggleTextStrikethrough",
  "strikethrough",
  "labels.textStrikethrough",
  {
    icon: TextStrikethroughIcon,
    // in the editor only: on the canvas, Cmd+Shift+X is cut (`actionCut`
    // ignores Shift, and two matching actions cancel each other)
    keyTest: (event, appState) =>
      !!appState.editingTextElement &&
      isWritableElement(event.target) &&
      event[KEYS.CTRL_OR_CMD] &&
      event.shiftKey &&
      !event.altKey &&
      matchKey(event, KEYS.X),
  },
);

const TEXT_STYLE_ACTIONS: Record<TextStyleToggleKey, Action> = {
  bold: actionToggleTextBold,
  italic: actionToggleTextItalic,
  underline: actionToggleTextUnderline,
  strikethrough: actionToggleTextStrikethrough,
};

/**
 * The text style action a key press in the text editor is the shortcut of
 * (Cmd/Ctrl+B, I, U, Shift+X; the lists' Cmd/Ctrl+Shift+8, 7, 9; the
 * link's Cmd/Ctrl+K).
 */
export const getTextStyleShortcutAction = (
  event: KeyboardEvent | React.KeyboardEvent,
  app: AppClassProperties,
) =>
  [
    ...Object.values(TEXT_STYLE_ACTIONS),
    ...Object.values(TEXT_LIST_ACTIONS),
    actionTextLink,
  ].find((action) =>
    action.keyTest?.(
      event,
      app.state,
      app.scene.getElementsIncludingDeleted(),
      app,
    ),
  ) ?? null;

// -----------------------------------------------------------------------------
// highlight (Tier 2)
// -----------------------------------------------------------------------------

/**
 * The highlight picker's fixed top picks: none, then light shades (the
 * background picker's), yellow first. Not customizable, so
 * `appState.colorTopPicks` doesn't change.
 */
export const TEXT_HIGHLIGHT_PICKS = [
  COLOR_PALETTE.transparent,
  COLOR_PALETTE.yellow[DEFAULT_ELEMENT_BACKGROUND_COLOR_INDEX],
  COLOR_PALETTE.green[DEFAULT_ELEMENT_BACKGROUND_COLOR_INDEX],
  COLOR_PALETTE.blue[DEFAULT_ELEMENT_BACKGROUND_COLOR_INDEX],
  COLOR_PALETTE.red[DEFAULT_ELEMENT_BACKGROUND_COLOR_INDEX],
] as ColorTuple;

/**
 * The text highlight picker (§10): the selection's highlight while editing,
 * else the selected texts' (a "mixed" swatch when they differ, the
 * transparent one without a highlight). Hidden without a text to style, and
 * on text with RTL characters, which can't show it.
 */
const TextHighlightPanel = ({
  elements,
  appState,
  updateData,
  app,
}: PanelComponentProps) => {
  const editorStyleState = useAtomValue(textEditorStyleStateAtom);
  const state = getTextStyleToolbarState(app, editorStyleState);
  if (!state || state.rtl) {
    return null;
  }
  const stylesPanelMode = deriveStylesPanelMode(app.editorInterface);
  const label = t("labels.textHighlight");
  const { highlight } = state;

  const picker = (
    <ColorPicker
      type="textHighlight"
      label={label}
      color={
        highlight.mixed ? null : highlight.value ?? COLOR_PALETTE.transparent
      }
      mixed={highlight.mixed}
      topPicks={TEXT_HIGHLIGHT_PICKS}
      palette={DEFAULT_ELEMENT_BACKGROUND_COLOR_PALETTE}
      onChange={(color) => updateData({ color })}
      elements={elements}
      appState={appState}
      updateData={updateData}
    />
  );

  return stylesPanelMode === "full" ? (
    <div>
      <h3 aria-hidden="true">{label}</h3>
      {picker}
    </div>
  ) : (
    <div className="compact-action-item">{picker}</div>
  );
};

/**
 * Highlights text (§10): over the selection while editing (the caret's
 * typing style when it's collapsed), else over all of every selected text
 * and label. `color` null or transparent removes the highlight; without
 * `color` it's an appState-only update (the picker's popup).
 */
export const actionChangeTextHighlight = register<
  Partial<AppState> & { color?: string | null }
>({
  name: "changeTextHighlight",
  label: "labels.textHighlight",
  icon: TextHighlightIcon,
  trackEvent: false,
  predicate: (elements, appState) => hasStylableTextTarget(appState, elements),
  perform: (elements, appState, value, app) => {
    const { color, ...appStateUpdates } = value ?? {};
    if (color === undefined) {
      return {
        appState: { ...appState, ...appStateUpdates },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    }
    const highlight = color && !isTransparent(color) ? color : null;
    return applyTextStyleAction(elements, appState, app, () => ({
      highlight,
    }));
  },
  PanelComponent: TextHighlightPanel,
});
