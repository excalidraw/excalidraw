import { CODES, KEYS } from "@excalidraw/common";
import {
  applyListEdits,
  getChecklistTickEdits,
  getListToggleEdits,
  getListToggleState,
  hasTextStyles,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
  textStylesUpdate,
  updateBoundElements,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type { ListEdit, ListType } from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import {
  TextBulletListIcon,
  TextChecklistIcon,
  TextNumberedListIcon,
} from "../components/icons";

import {
  changeProperty,
  offsetElementAfterFontResize,
} from "./actionProperties";
import { register } from "./register";
import { getTextStyleTargets, hasStylableTextTarget } from "./textStyleState";

import type { AppClassProperties, AppState } from "../types";
import type { Action, ActionResult } from "./types";

/**
 * `element` with `edits` applied to its text (and its styles re-keyed),
 * re-wrapped and re-measured as a font size change is: a label or a
 * fixed-width text re-wraps (a container grows, a sticky note refits), a
 * free text stays anchored by its alignment.
 */
const applyListEditsToElement = (
  element: ExcalidrawTextElement,
  edits: readonly ListEdit[],
  app: AppClassProperties,
): ExcalidrawTextElement => {
  const { text, textStyles } = applyListEdits(
    element.originalText,
    element.textStyles,
    edits,
  );
  const nextElement: ExcalidrawTextElement = newElementWith(element, {
    originalText: text,
    // (a free text that grows with its content isn't wrapped; any other
    // is re-wrapped from `originalText` below)
    text,
    // (unstyled text never gets the key, I6)
    ...(hasTextStyles(element.textStyles) ? textStylesUpdate(textStyles) : {}),
  });
  redrawTextBoundingBox(
    nextElement,
    app.scene.getContainerElement(element),
    app.scene,
    app.renderEnvironment,
  );
  return offsetElementAfterFontResize(element, nextElement, app.scene);
};

/** the elements, the changed texts among them, as one history entry */
const getListActionResult = (
  nextElements: readonly ExcalidrawElement[],
  changed: readonly NonDeleted<ExcalidrawTextElement>[],
  appState: AppState,
  app: AppClassProperties,
): ActionResult => {
  if (!changed.length) {
    return false;
  }
  // arrows bound to the texts follow their new size
  for (const element of changed) {
    updateBoundElements(element, app.scene, {
      renderEnvironment: app.renderEnvironment,
    });
  }
  return {
    elements: nextElements,
    appState: { ...appState },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  };
};

/**
 * Toggles a list (§13). While editing, it goes through the editor's session,
 * over the lines the selection touches (no history entry until submit,
 * D13). Otherwise it goes over all of every selected text and label: when
 * they're all lists of `type` the markers are removed, else every one
 * becomes one, as one history entry. Lists are plain text, so text with RTL
 * characters has them too.
 */
const applyListToggleAction = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  app: AppClassProperties,
  type: ListType,
): ActionResult => {
  const session = app.text.textEditorSession;
  if (session) {
    session.toggleList(type);
    return false;
  }

  const targets = getTextStyleTargets(elements, appState);
  if (!targets.length) {
    return false;
  }
  const remove = targets.every(
    (element) => getListToggleState(element.originalText, type, null) === "on",
  );
  const targetIds = new Set(targets.map((element) => element.id));
  const changed: NonDeleted<ExcalidrawTextElement>[] = [];

  const nextElements = changeProperty(
    elements,
    appState,
    (element) => {
      if (!isTextElement(element) || !targetIds.has(element.id)) {
        return element;
      }
      const result = getListToggleEdits(
        element.originalText,
        element.textStyles,
        type,
        null,
        { remove },
      );
      if (!result) {
        return element;
      }
      const nextElement = applyListEditsToElement(element, result.edits, app);
      changed.push(nextElement as NonDeleted<ExcalidrawTextElement>);
      return nextElement;
    },
    true,
  );

  return getListActionResult(nextElements, changed, appState, app);
};

/** Cmd/Ctrl+Shift+`code`, for a text to toggle the list of */
const listKeyTest =
  (
    code: typeof CODES.EIGHT | typeof CODES.SEVEN | typeof CODES.NINE,
  ): Action["keyTest"] =>
  (event, appState, elements) =>
    event[KEYS.CTRL_OR_CMD] &&
    event.shiftKey &&
    !event.altKey &&
    // (by code: Shift gives `*`, `&` and `(`, or other keys elsewhere)
    event.code === code &&
    hasStylableTextTarget(appState, elements);

const createToggleListAction = (
  name: "toggleBulletList" | "toggleNumberedList" | "toggleChecklist",
  type: ListType,
  label: string,
  extra: Pick<Action, "icon" | "keyTest">,
) =>
  register({
    name,
    label,
    trackEvent: { category: "element" },
    predicate: (elements, appState) =>
      hasStylableTextTarget(appState, elements),
    perform: (elements, appState, _, app) =>
      applyListToggleAction(elements, appState, app, type),
    ...extra,
  });

export const actionToggleBulletList = createToggleListAction(
  "toggleBulletList",
  "bullet",
  "labels.textBulletList",
  { icon: TextBulletListIcon, keyTest: listKeyTest(CODES.EIGHT) },
);

export const actionToggleNumberedList = createToggleListAction(
  "toggleNumberedList",
  "numbered",
  "labels.textNumberedList",
  { icon: TextNumberedListIcon, keyTest: listKeyTest(CODES.SEVEN) },
);

export const actionToggleChecklist = createToggleListAction(
  "toggleChecklist",
  "checklist",
  "labels.textChecklist",
  { icon: TextChecklistIcon, keyTest: listKeyTest(CODES.NINE) },
);

export const TEXT_LIST_ACTIONS: Record<ListType, Action> = {
  bullet: actionToggleBulletList,
  numbered: actionToggleNumberedList,
  checklist: actionToggleChecklist,
};

/**
 * Ticks or unticks one checklist item (D23) of a text that isn't being
 * edited: the item on the hard line of `offset` in `elementId`'s
 * `originalText`. One history entry; the selection is left alone. A click
 * on a box with the selection tool does it (`AppText`); while editing, the
 * editor's session does it instead.
 */
export const actionTickChecklistItem = register<{
  elementId: string;
  offset: number;
}>({
  name: "tickChecklistItem",
  label: "labels.textChecklistTick",
  trackEvent: false,
  perform: (elements, appState, value, app) => {
    if (!value || appState.editingTextElement?.id === value.elementId) {
      return false;
    }
    const changed: NonDeleted<ExcalidrawTextElement>[] = [];
    const nextElements = elements.map((element) => {
      if (
        element.id !== value.elementId ||
        !isTextElement(element) ||
        element.isDeleted
      ) {
        return element;
      }
      const result = getChecklistTickEdits(
        element.originalText,
        element.textStyles,
        { start: value.offset, end: value.offset },
      );
      if (!result) {
        return element;
      }
      const nextElement = applyListEditsToElement(element, result.edits, app);
      changed.push(nextElement as NonDeleted<ExcalidrawTextElement>);
      return nextElement;
    });
    return getListActionResult(nextElements, changed, appState, app);
  },
});
