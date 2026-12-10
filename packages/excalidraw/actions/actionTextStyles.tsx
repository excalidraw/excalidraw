import type { TextStyleToggleKey } from "@excalidraw/element";

import { register } from "./register";
import { hasStylableTextTarget } from "./textStyleState";
import { applyTextStyleAction } from "./textStyles";

import type { ActionName } from "./types";

/**
 * A text style toggle (§10): mixed or off turns the style on (over the
 * selection while editing, else over all of every selected text), on turns
 * it off.
 */
const createToggleTextStyleAction = <Name extends ActionName>(
  name: Name,
  key: TextStyleToggleKey,
  label: string,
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
  });

export const actionToggleTextBold = createToggleTextStyleAction(
  "toggleTextBold",
  "bold",
  "labels.textBold",
);

export const actionToggleTextItalic = createToggleTextStyleAction(
  "toggleTextItalic",
  "italic",
  "labels.textItalic",
);

export const actionToggleTextUnderline = createToggleTextStyleAction(
  "toggleTextUnderline",
  "underline",
  "labels.textUnderline",
);

export const actionToggleTextStrikethrough = createToggleTextStyleAction(
  "toggleTextStrikethrough",
  "strikethrough",
  "labels.textStrikethrough",
);
