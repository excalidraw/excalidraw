import {
  KEYS,
  hasRTLChars,
  isWritableElement,
  matchKey,
  parseTextLinkInput,
} from "@excalidraw/common";
import { getValueState, hasLinkInRange } from "@excalidraw/element";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { LinkIcon } from "../components/icons";
import { editorJotaiStore, textLinkEditorAtom } from "../editor-jotai";

import { register } from "./register";
import { getTextStyleTargets, hasStylableTextTarget } from "./textStyleState";
import { applyTextStyleAction } from "./textStyles";

import type { AppClassProperties, AppState } from "../types";
import type { ActionResult } from "./types";

/**
 * Opens the text link editor (`TextLinkEditor`) over what the link action
 * acts on: while editing, the selection (at a caret, the link or the word
 * it's in); otherwise all of every selected text and label. Not on text
 * with RTL characters, which can't show styles.
 */
const openTextLinkEditor = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  app: AppClassProperties,
): ActionResult => {
  const session = app.text.textEditorSession;
  if (session) {
    const target = hasRTLChars(session.text) ? null : session.getLinkTarget();
    if (!target) {
      return false;
    }
    editorJotaiStore.set(textLinkEditorAtom, {
      editing: {
        elementId: session.elementId,
        start: target.start,
        end: target.end,
      },
      link: target.link,
      hasLink: target.hasLink,
    });
    return false;
  }

  const targets = getTextStyleTargets(elements, appState).filter(
    (element) => !hasRTLChars(element.originalText),
  );
  if (!targets.length) {
    return false;
  }
  const links = new Set(
    targets.map(({ textStyles, originalText }) => {
      const state = getValueState(
        textStyles,
        originalText,
        0,
        originalText.length,
        "link",
      );
      return state.mixed ? null : state.value ?? null;
    }),
  );
  editorJotaiStore.set(textLinkEditorAtom, {
    editing: null,
    link: links.size === 1 ? [...links][0] : null,
    hasLink: targets.some(({ textStyles, originalText }) =>
      hasLinkInRange(textStyles, 0, originalText.length),
    ),
  });
  return false;
};

/**
 * Links (`link` a string) or unlinks (`link` null) what the open text link
 * editor is for: while editing, its range of the edited text, through the
 * session (one undo step; history captures on submit, D13); otherwise all
 * of every selected text and label, as one history entry. A link that
 * isn't an http(s) or mailto one (`parseTextLinkInput`) changes nothing.
 */
const applyTextLink = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  app: AppClassProperties,
  input: string | null,
): ActionResult => {
  const link = input === null ? null : parseTextLinkInput(input);
  if (input !== null && !link) {
    return false;
  }
  const session = app.text.textEditorSession;
  if (session) {
    const editing = editorJotaiStore.get(textLinkEditorAtom)?.editing;
    const target =
      editing?.elementId === session.elementId
        ? editing
        : session.getLinkTarget();
    if (!target || hasRTLChars(session.text)) {
      return false;
    }
    session.setLink(target.start, target.end, link);
    return false;
  }
  return applyTextStyleAction(elements, appState, app, () => ({ link }));
};

/**
 * Text links (Tier 6). Without a value it opens the text link editor; with
 * `{ link }` it links (or, with null, unlinks) what the editor is for.
 * Cmd/Ctrl+K while editing a text (on the canvas it stays the element
 * link, `hyperlink`, D25).
 */
export const actionTextLink = register<{ link: string | null } | null>({
  name: "textLink",
  label: "labels.textLink",
  icon: LinkIcon,
  trackEvent: { category: "element" },
  predicate: (elements, appState) => hasStylableTextTarget(appState, elements),
  perform: (elements, appState, value, app) =>
    value
      ? applyTextLink(elements, appState, app, value.link)
      : openTextLinkEditor(elements, appState, app),
  keyTest: (event, appState) =>
    !!appState.editingTextElement &&
    isWritableElement(event.target) &&
    event[KEYS.CTRL_OR_CMD] &&
    !event.shiftKey &&
    !event.altKey &&
    matchKey(event, KEYS.K),
});
