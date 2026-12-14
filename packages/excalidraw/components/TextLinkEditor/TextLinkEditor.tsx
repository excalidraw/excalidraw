import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import {
  KEYS,
  parseTextLinkInput,
  sceneCoordsToViewportCoords,
} from "@excalidraw/common";
import {
  computeTextElementLayout,
  getElementAbsoluteCoords,
  getSelectionRects,
  isTextElement,
} from "@excalidraw/element";
import { pointFrom, pointRotateRads } from "@excalidraw/math";

import type { GlobalPoint } from "@excalidraw/math";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import { actionTextLink } from "../../actions/actionTextLink";
import { getTextStyleTargets } from "../../actions/textStyleState";
import {
  editorJotaiStore,
  TEXT_LINK_EDITOR_CLASS,
  textLinkEditorAtom,
  useAtomValue,
} from "../../editor-jotai";
import { restoreCaretPosition } from "../../hooks/useTextEditorFocus";
import { t } from "../../i18n";
import { useApp, useExcalidrawAppState } from "../App.context";
import { IconButton } from "../IconButton";
import { TrashIcon } from "../icons";

import "../hyperlink/Hyperlink.scss";

import "./TextLinkEditor.scss";

import type { TextLinkEditorState } from "../../editor-jotai";
import type { AppClassProperties, AppState } from "../../types";

const POPUP_WIDTH = 380;
const POPUP_HEIGHT = 42;
const POPUP_PADDING = 5;
const POPUP_GAP = 10;

/**
 * Where the editor points, in scene coordinates: the top middle of the
 * first line of the range it links while editing, else the top middle of
 * the first selected text.
 */
const getAnchor = (
  app: AppClassProperties,
  appState: AppState,
  state: TextLinkEditorState,
) => {
  const elementsMap = app.scene.getNonDeletedElementsMap();
  let element: ExcalidrawTextElement | undefined;
  if (state.editing) {
    const edited = app.scene.getElement(state.editing.elementId);
    element = edited && isTextElement(edited) ? edited : undefined;
  } else {
    element = getTextStyleTargets(
      app.scene.getNonDeletedElements(),
      appState,
    )[0];
  }
  if (!element) {
    return null;
  }
  const layout =
    state.editing &&
    element.originalText.length >= state.editing.end &&
    computeTextElementLayout(element, app.renderEnvironment);
  const rect =
    layout && state.editing
      ? getSelectionRects(
          layout,
          element.textAlign,
          element.width,
          state.editing.start,
          state.editing.end,
          app.renderEnvironment,
        )[0]
      : undefined;
  if (!rect) {
    const [x1, y1, x2] = getElementAbsoluteCoords(element, elementsMap);
    return { x: (x1 + x2) / 2, y: y1 };
  }
  const [x, y] = pointRotateRads(
    pointFrom<GlobalPoint>(
      element.x + rect.x + rect.width / 2,
      element.y + rect.y,
    ),
    pointFrom<GlobalPoint>(
      element.x + element.width / 2,
      element.y + element.height / 2,
    ),
    element.angle,
  );
  return { x, y };
};

/**
 * The text link editor (Tier 6): an inline popover, styled as the element
 * link editor, with the link of what the link action acts on (see
 * `actionTextLink`). Enter links (an http(s) or mailto link, else it says
 * the link can't be used and stays open), Escape and a focus that leaves
 * it cancel, the trash button (when any of it has a link) unlinks. While editing a text, the text
 * editor keeps editing meanwhile and gets the focus back after, with the
 * range selected.
 */
export const TextLinkEditor = () => {
  const state = useAtomValue(textLinkEditorAtom);
  return state ? <TextLinkEditorPopover state={state} /> : null;
};

const TextLinkEditorPopover = ({ state }: { state: TextLinkEditorState }) => {
  const app = useApp();
  const appState = useExcalidrawAppState();
  const [value, setValue] = useState(state.link ?? "");
  const [invalid, setInvalid] = useState(false);
  const closed = useRef(false);

  const editedElementId = state.editing?.elementId;
  const isStale =
    editedElementId !== undefined &&
    appState.editingTextElement?.id !== editedElementId;

  // the edit it was for is over (submitted, or its text went away)
  useEffect(() => {
    if (isStale && editorJotaiStore.get(textLinkEditorAtom) === state) {
      editorJotaiStore.set(textLinkEditorAtom, null);
    }
  }, [isStale, state]);

  if (isStale) {
    return null;
  }

  const close = ({ refocus }: { refocus: boolean }) => {
    if (closed.current) {
      return;
    }
    closed.current = true;
    if (editorJotaiStore.get(textLinkEditorAtom) === state) {
      editorJotaiStore.set(textLinkEditorAtom, null);
    }
    if (refocus && state.editing) {
      restoreCaretPosition(
        { start: state.editing.start, end: state.editing.end },
        app.ownerDocument,
      );
    }
  };

  const apply = (link: string | null) => {
    app.actionManager.executeAction(actionTextLink, "ui", { link });
  };

  const submit = () => {
    if (!value.trim()) {
      // (an emptied link unlinks, all of it: some may be linked)
      if (state.hasLink) {
        apply(null);
      }
      close({ refocus: true });
      return;
    }
    if (!parseTextLinkInput(value)) {
      setInvalid(true);
      return;
    }
    apply(value);
    close({ refocus: true });
  };

  const anchor = getAnchor(app, appState, state);
  if (!anchor) {
    return null;
  }
  const viewport = sceneCoordsToViewportCoords(
    { sceneX: anchor.x, sceneY: anchor.y },
    appState,
  );
  const left = Math.max(
    POPUP_PADDING,
    Math.min(
      viewport.x - appState.offsetLeft - POPUP_WIDTH / 2,
      appState.width - POPUP_WIDTH - POPUP_PADDING,
    ),
  );
  const top = Math.max(
    POPUP_PADDING,
    viewport.y - appState.offsetTop - POPUP_HEIGHT - POPUP_GAP,
  );

  return (
    <div
      className={clsx("excalidraw-hyperlinkContainer", TEXT_LINK_EDITOR_CLASS)}
      style={{ top, left, width: POPUP_WIDTH, padding: POPUP_PADDING }}
      data-testid="text-link-editor"
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && event.currentTarget.contains(next)) {
          return;
        }
        // (a press elsewhere: back to the text, unless it's where the
        // focus went)
        close({
          refocus: !next || !(next as Element).closest?.(".excalidraw-wysiwyg"),
        });
      }}
    >
      <input
        className={clsx("excalidraw-hyperlinkContainer-input", {
          "is-invalid": invalid,
        })}
        placeholder={t("labels.link.hint")}
        aria-label={t("labels.textLink")}
        aria-invalid={invalid}
        title={invalid ? t("labels.textLinkInvalid") : undefined}
        value={value}
        autoFocus
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          // (not the canvas' or the text editor's)
          event.stopPropagation();
          if (event[KEYS.CTRL_OR_CMD] && event.key === KEYS.K) {
            event.preventDefault();
          } else if (event.key === KEYS.ENTER) {
            event.preventDefault();
            submit();
          } else if (event.key === KEYS.ESCAPE) {
            event.preventDefault();
            close({ refocus: true });
          }
        }}
      />
      {invalid && (
        <div className="excalidraw-textLinkEditor__error" role="alert">
          {t("labels.textLinkInvalid")}
        </div>
      )}
      {state.hasLink && (
        <div
          className="excalidraw-hyperlinkContainer__buttons"
          // (the input keeps the focus: some browsers don't focus a
          // pressed button, and the editor would close first)
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
        >
          <IconButton
            type="button"
            title={t("labels.textLinkRemove")}
            aria-label={t("labels.textLinkRemove")}
            label={t("labels.textLinkRemove")}
            onClick={() => {
              apply(null);
              close({ refocus: true });
            }}
            className="excalidraw-hyperlinkContainer--remove"
            icon={TrashIcon}
          />
        </div>
      )}
    </div>
  );
};
