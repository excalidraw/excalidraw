import {
  KEYS,
  deriveStylesPanelMode,
  isWritableElement,
  matchKey,
} from "@excalidraw/common";

import type { TextStyleToggleKey } from "@excalidraw/element";

import { TextStyleToggles } from "../components/TextStyleToggles";
import {
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "../components/icons";
import { textEditorStyleStateAtom, useAtomValue } from "../editor-jotai";
import {
  restoreCaretPosition,
  withCaretPositionPreservation,
} from "../hooks/useTextEditorFocus";

import { register } from "./register";
import {
  getTextStyleToolbarState,
  hasStylableTextTarget,
} from "./textStyleState";
import { applyTextStyleAction } from "./textStyles";

import type { AppClassProperties } from "../types";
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
 * The four toggles, rendered once (through bold's `PanelComponent`). Reads
 * the editor's style state from its atom: the panels don't re-render on
 * caret moves otherwise.
 */
const TextStylePanel = ({ appState, app, data }: PanelComponentProps) => {
  const editorStyleState = useAtomValue(textEditorStyleStateAtom);
  const state = getTextStyleToolbarState(app, editorStyleState);
  if (!state) {
    return null;
  }
  const isCompact = deriveStylesPanelMode(app.editorInterface) !== "full";
  const isEditingText = !!appState.editingTextElement;

  return (
    <TextStyleToggles
      state={state}
      onToggle={(key) => {
        withCaretPositionPreservation(
          () => app.actionManager.executeAction(TEXT_STYLE_ACTIONS[key], "ui"),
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
      }}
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
 * (Cmd/Ctrl+B, I, U, Shift+X).
 */
export const getTextStyleShortcutAction = (
  event: KeyboardEvent | React.KeyboardEvent,
  app: AppClassProperties,
) =>
  Object.values(TEXT_STYLE_ACTIONS).find((action) =>
    action.keyTest?.(
      event,
      app.state,
      app.scene.getElementsIncludingDeleted(),
      app,
    ),
  ) ?? null;
