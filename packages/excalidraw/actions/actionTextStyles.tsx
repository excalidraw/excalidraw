import { deriveStylesPanelMode } from "@excalidraw/common";

import type { TextStyleToggleKey } from "@excalidraw/element";

import { TextStyleToggles } from "../components/TextStyleToggles";
import {
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "../components/icons";
import { textEditorStyleStateAtom, useAtomValue } from "../editor-jotai";
import { withCaretPositionPreservation } from "../hooks/useTextEditorFocus";

import { register } from "./register";
import {
  getTextStyleToolbarState,
  hasStylableTextTarget,
} from "./textStyleState";
import { applyTextStyleAction } from "./textStyles";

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
  extra: Pick<Action, "icon" | "PanelComponent">,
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

  return (
    <TextStyleToggles
      state={state}
      onToggle={(key) =>
        withCaretPositionPreservation(
          () => app.actionManager.executeAction(TEXT_STYLE_ACTIONS[key], "ui"),
          isCompact,
          !!appState.editingTextElement,
          data?.onPreventClose,
        )
      }
    />
  );
};

export const actionToggleTextBold = createToggleTextStyleAction(
  "toggleTextBold",
  "bold",
  "labels.textBold",
  { icon: TextBoldIcon, PanelComponent: TextStylePanel },
);

export const actionToggleTextItalic = createToggleTextStyleAction(
  "toggleTextItalic",
  "italic",
  "labels.textItalic",
  { icon: TextItalicIcon },
);

export const actionToggleTextUnderline = createToggleTextStyleAction(
  "toggleTextUnderline",
  "underline",
  "labels.textUnderline",
  { icon: TextUnderlineIcon },
);

export const actionToggleTextStrikethrough = createToggleTextStyleAction(
  "toggleTextStrikethrough",
  "strikethrough",
  "labels.textStrikethrough",
  { icon: TextStrikethroughIcon },
);

const TEXT_STYLE_ACTIONS: Record<TextStyleToggleKey, Action> = {
  bold: actionToggleTextBold,
  italic: actionToggleTextItalic,
  underline: actionToggleTextUnderline,
  strikethrough: actionToggleTextStrikethrough,
};
