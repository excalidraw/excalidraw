import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  VERTICAL_ALIGN,
  deriveStylesPanelMode,
} from "@excalidraw/common";

import {
  getBaseFontSize,
  getBoundTextElement,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
} from "@excalidraw/element";

import type { FontFamily } from "@excalidraw/common";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawTextElement,
  TextAlign,
  VerticalAlign,
} from "@excalidraw/element/types";

import {
  actionChangeFontFamily,
  actionChangeFontSize,
  actionChangeTextAlign,
  actionChangeVerticalAlign,
  getFormValue,
} from "../../actions/actionProperties";
import { useUIAppState } from "../../context/ui-appState";
import {
  restoreCaretPosition,
  withCaretPositionPreservation,
} from "../../hooks/useTextEditorFocus";
import { t } from "../../i18n";
import { getSelectedElements } from "../../scene";
import {
  useApp,
  useExcalidrawActionManager,
  useStylesPanelMode,
} from "../App.context";
import { FontPicker } from "../FontPicker/FontPicker";
import { RadioSelection } from "../RadioSelection";
import {
  FontSizeExtraLargeIcon,
  FontSizeLargeIcon,
  FontSizeMediumIcon,
  FontSizeSmallIcon,
  TextAlignBottomIcon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  TextAlignMiddleIcon,
  TextAlignRightIcon,
  TextAlignTopIcon,
} from "../icons";

import type { ChangeFontFamilyData } from "../../actions/actionProperties";
import type { ActionControlProps } from "../ActionControl";

export const FontSizeControl = ({ data }: ActionControlProps) => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ExcalidrawTextElement["fontSize"]) =>
    actionManager.executeInteractiveAction(actionChangeFontSize, value);

  const isCompact = useStylesPanelMode() !== "full";

  return (
    <fieldset>
      <legend>{t("labels.fontSize")}</legend>
      <div className="buttonList">
        <RadioSelection
          group="font-size"
          options={[
            {
              value: FONT_SIZES.sm,
              text: t("labels.small"),
              icon: FontSizeSmallIcon,
              testId: "fontSize-small",
            },
            {
              value: FONT_SIZES.md,
              text: t("labels.medium"),
              icon: FontSizeMediumIcon,
              testId: "fontSize-medium",
            },
            {
              value: FONT_SIZES.lg,
              text: t("labels.large"),
              icon: FontSizeLargeIcon,
              testId: "fontSize-large",
            },
            {
              value: FONT_SIZES.xl,
              text: t("labels.veryLarge"),
              icon: FontSizeExtraLargeIcon,
              testId: "fontSize-veryLarge",
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) => {
              const elementsMap = app.scene.getNonDeletedElementsMap();
              if (isTextElement(element)) {
                return getBaseFontSize(element, elementsMap);
              }
              const boundTextElement = getBoundTextElement(
                element,
                elementsMap,
              );
              if (boundTextElement) {
                return getBaseFontSize(boundTextElement, elementsMap);
              }
              return null;
            },
            (element) =>
              isTextElement(element) ||
              getBoundTextElement(
                element,
                app.scene.getNonDeletedElementsMap(),
              ) !== null,
            (hasSelection) =>
              hasSelection
                ? null
                : appState.currentItemFontSize || DEFAULT_FONT_SIZE,
          )}
          onChange={(value) => {
            withCaretPositionPreservation(
              () => updateData(value),
              isCompact,
              !!appState.editingTextElement,
              data?.onPreventClose,
            );
          }}
        />
      </div>
    </fieldset>
  );
};

export const FontFamilyControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ChangeFontFamilyData) =>
    actionManager.executeInteractiveAction(actionChangeFontFamily, value);

  const cachedElementsRef = useRef<ElementsMap>(new Map());
  const prevSelectedFontFamilyRef = useRef<FontFamily | null>(null);
  // relying on state batching as multiple `FontPicker` handlers could be called in rapid succession and we want to combine them
  const [batchedData, setBatchedData] = useState<ChangeFontFamilyData>({});
  const isUnmounted = useRef(true);
  const pendingRefreshRef = useRef(false);
  /** a hover preview is applied to the scene, and not taken back yet */
  const isPreviewAppliedRef = useRef(false);
  const stylesPanelMode = useStylesPanelMode();

  const refreshCachedElements = useCallback(
    (activeHoveredFontFamily?: FontFamily | null) => {
      if (isUnmounted.current) {
        return;
      }

      // a live hover mutation must not leak into the snapshot: a font load
      // settling mid-preview would make the later hover-leave reset
      // "restore" the merely-hovered family permanently. Defer to the
      // batched-data effect below, which runs once the hover clears.
      // Committed app state lags the action by a React batch, so it's only
      // a fallback for callers not passing the hover state
      const hovered =
        activeHoveredFontFamily !== undefined
          ? activeHoveredFontFamily
          : app.state.currentHoveredFontFamily;
      if (hovered != null) {
        pendingRefreshRef.current = true;
        return;
      }

      for (const id of cachedElementsRef.current.keys()) {
        const element = app.scene.getElement(id);
        if (element) {
          cachedElementsRef.current.set(id, newElementWith(element, {}, true));
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [app],
  );

  const selectedFontFamily = useMemo(() => {
    const getFontFamily = (
      elementsArray: readonly ExcalidrawElement[],
      elementsMap: ElementsMap,
    ) =>
      getFormValue(
        elementsArray,
        app,
        (element) => {
          if (isTextElement(element)) {
            return element.fontFamily;
          }
          const boundTextElement = getBoundTextElement(element, elementsMap);
          if (boundTextElement) {
            return boundTextElement.fontFamily;
          }
          return null;
        },
        (element) =>
          isTextElement(element) ||
          getBoundTextElement(element, elementsMap) !== null,
        (hasSelection) =>
          hasSelection
            ? null
            : appState.currentItemFontFamily || DEFAULT_FONT_FAMILY,
      );

    if (batchedData.currentItemFontFamily) {
      return batchedData.currentItemFontFamily;
    }

    // popup opened, use cached elements
    if (
      batchedData.openPopup === "fontFamily" &&
      appState.openPopup === "fontFamily"
    ) {
      return getFontFamily(
        Array.from(cachedElementsRef.current?.values() ?? []),
        cachedElementsRef.current,
      );
    }

    // popup closed, use all elements
    if (!batchedData.openPopup && appState.openPopup !== "fontFamily") {
      return getFontFamily(elements, app.scene.getNonDeletedElementsMap());
    }

    // popup props are not in sync, hence we are in the middle of an update, so keeping the previous value we've had
    return prevSelectedFontFamilyRef.current;
  }, [
    batchedData.openPopup,
    batchedData.currentItemFontFamily,
    appState,
    elements,
    app,
  ]);

  useEffect(() => {
    prevSelectedFontFamilyRef.current = selectedFontFamily;
  }, [selectedFontFamily]);

  useEffect(() => {
    if (Object.keys(batchedData).length) {
      let data = batchedData;
      if (batchedData.resetAll || batchedData.currentItemFontFamily) {
        isPreviewAppliedRef.current = false;
      } else if (
        batchedData.currentHoveredFontFamily &&
        !isPreviewAppliedRef.current
      ) {
        // A preview starts here. What it's taken back to is the scene as
        // it is now, not as it was when the picker opened - it may have
        // been open for a while, with collaborators at work
        isPreviewAppliedRef.current = true;
        refreshCachedElements(null);
        data = {
          ...batchedData,
          cachedElements: new Map(cachedElementsRef.current),
        };
      }
      updateData(data);
      // the async font load path re-runs this from within the action once it
      // settles. Hover is passed explicitly - committed app state still
      // holds the pre-action value here
      batchedData.refreshCache?.(batchedData.currentHoveredFontFamily ?? null);

      // a refresh deferred while a hover preview was live (see
      // `refreshCachedElements`) runs now that it cleared: the hover-leave
      // reset just restored pre-load geometry, so redraw with the (by now
      // loaded) faces first, then re-snapshot
      if (
        pendingRefreshRef.current &&
        batchedData.currentHoveredFontFamily === null
      ) {
        pendingRefreshRef.current = false;

        if (cachedElementsRef.current.size) {
          // keep the repair out of the next action's undo delta. NOT via
          // `runSceneRepair`: a hover-clear can't coincide with a gesture,
          // and the re-snapshot below must follow synchronously
          app.fonts.instance.onBeforeSceneMutation();

          for (const id of cachedElementsRef.current.keys()) {
            const element = app.scene.getElement(id);
            if (element && isTextElement(element)) {
              redrawTextBoundingBox(
                element,
                app.scene.getContainerElement(element),
                app.scene,
                app.renderEnvironment,
              );
            }
          }
        }

        refreshCachedElements(null);
      }

      // reset the data after we've used the data
      setBatchedData({});
    }
    // call update only on internal state changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchedData]);

  useEffect(() => {
    isUnmounted.current = false;

    return () => {
      isUnmounted.current = true;
    };
  }, []);

  const getResetData = (): ChangeFontFamilyData => ({
    currentHoveredFontFamily: null,
    cachedElements: new Map(cachedElementsRef.current),
    resetAll: true,
  });

  const updateDataRef = useRef(updateData);
  updateDataRef.current = updateData;
  const isOpened = appState.openPopup === "fontFamily";

  // the cache lives while the popup is open - `onPopupChange(false)` also
  // fires when it stays open (i.e. StrictMode, compact mode refocusing the
  // editor). A close from outside the picker may unmount us before batched
  // data applies, so revert a live preview right away
  useEffect(() => {
    if (!isOpened) {
      return;
    }
    const cachedElements = cachedElementsRef.current;
    return () => {
      isPreviewAppliedRef.current = false;
      if (cachedElements.size && app.state.currentHoveredFontFamily) {
        updateDataRef.current(getResetData());
        // a batched reset would only repeat this
        setBatchedData({});
      }
      cachedElements.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpened, app]);

  return (
    <>
      {stylesPanelMode === "full" && <legend>{t("labels.fontFamily")}</legend>}
      <FontPicker
        isOpened={isOpened}
        selectedFontFamily={selectedFontFamily}
        hoveredFontFamily={appState.currentHoveredFontFamily}
        topPicks={appState.fontTopPicks}
        compactMode={stylesPanelMode !== "full"}
        onTopPicksChange={(fontTopPicks) => updateData({ fontTopPicks })}
        onSelect={(fontFamily, { keepOpen } = {}) => {
          // caret preservation is owned by the picker (`useFontResolution`'s
          // `select`) - wrapping again here would schedule a competing
          // restore
          setBatchedData({
            openPopup: keepOpen ? "fontFamily" : null,
            currentHoveredFontFamily: null,
            currentItemFontFamily: fontFamily,
            refreshCache: keepOpen ? refreshCachedElements : undefined,
          });

          if (!keepOpen) {
            // defensive clear so immediate close won't abuse the cached elements
            cachedElementsRef.current.clear();
          }
        }}
        onHover={(fontFamily) => {
          setBatchedData({
            currentHoveredFontFamily: fontFamily,
            cachedElements: new Map(cachedElementsRef.current),
            resetContainers: true,
          });
        }}
        onLeave={() => {
          setBatchedData(getResetData());
        }}
        onPopupChange={(open) => {
          // WARN: read state through the stable `app` handle, never the
          // render-scoped `appState`/`elements` props - `FontPicker`'s memo
          // skips re-renders, so this closure may be from an older render
          // than the state it must act on
          if (open) {
            // open, populate the cache from scratch
            cachedElementsRef.current.clear();

            const { editingTextElement } = app.state;

            // still check type to be safe
            if (editingTextElement?.type === "text") {
              // retrieve the latest version from the scene, as `editingTextElement` isn't mutated
              const latesteditingTextElement = app.scene.getElement(
                editingTextElement.id,
              );

              // inside the wysiwyg editor
              cachedElementsRef.current.set(
                editingTextElement.id,
                newElementWith(
                  latesteditingTextElement || editingTextElement,
                  {},
                  true,
                ),
              );
            } else {
              const selectedElements = getSelectedElements(
                app.scene.getNonDeletedElements(),
                app.state,
                {
                  includeBoundTextElement: true,
                },
              );

              for (const element of selectedElements) {
                cachedElementsRef.current.set(
                  element.id,
                  newElementWith(element, {}, true),
                );
              }
            }

            setBatchedData((data) => ({
              ...data,
              openPopup: "fontFamily",
            }));
          } else {
            setBatchedData(getResetData());

            // Refocus text editor when font picker closes if we were editing text
            if (
              deriveStylesPanelMode(app.editorInterface) !== "full" &&
              app.state.editingTextElement
            ) {
              restoreCaretPosition(null, app.ownerDocument); // Just refocus without saved position
            }
          }
        }}
      />
    </>
  );
};

export const TextAlignControl = ({ data }: ActionControlProps) => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: TextAlign) =>
    actionManager.executeInteractiveAction(actionChangeTextAlign, value);

  const elementsMap = app.scene.getNonDeletedElementsMap();
  const isCompact = useStylesPanelMode() !== "full";

  return (
    <fieldset>
      <legend>{t("labels.textAlign")}</legend>
      <div className="buttonList">
        <RadioSelection<TextAlign>
          group="text-align"
          options={[
            {
              value: "left",
              text: t("labels.left"),
              icon: TextAlignLeftIcon,
              testId: "align-left",
            },
            {
              value: "center",
              text: t("labels.center"),
              icon: TextAlignCenterIcon,
              testId: "align-horizontal-center",
            },
            {
              value: "right",
              text: t("labels.right"),
              icon: TextAlignRightIcon,
              testId: "align-right",
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) => {
              if (isTextElement(element)) {
                return element.textAlign;
              }
              const boundTextElement = getBoundTextElement(
                element,
                elementsMap,
              );
              if (boundTextElement) {
                return boundTextElement.textAlign;
              }
              return null;
            },
            (element) =>
              isTextElement(element) ||
              getBoundTextElement(element, elementsMap) !== null,
            (hasSelection) =>
              hasSelection ? null : appState.currentItemTextAlign,
          )}
          onChange={(value) => {
            withCaretPositionPreservation(
              () => updateData(value),
              isCompact,
              !!appState.editingTextElement,
              data?.onPreventClose,
            );
          }}
        />
      </div>
    </fieldset>
  );
};

export const VerticalAlignControl = ({ data }: ActionControlProps) => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: VerticalAlign) =>
    actionManager.executeInteractiveAction(actionChangeVerticalAlign, value);

  const isCompact = useStylesPanelMode() !== "full";
  return (
    <fieldset>
      <div className="buttonList">
        <RadioSelection<VerticalAlign>
          group="text-align"
          options={[
            {
              value: VERTICAL_ALIGN.TOP,
              text: t("labels.alignTop"),
              icon: <TextAlignTopIcon theme={appState.theme} />,
              testId: "align-top",
            },
            {
              value: VERTICAL_ALIGN.MIDDLE,
              text: t("labels.centerVertically"),
              icon: <TextAlignMiddleIcon theme={appState.theme} />,
              testId: "align-middle",
            },
            {
              value: VERTICAL_ALIGN.BOTTOM,
              text: t("labels.alignBottom"),
              icon: <TextAlignBottomIcon theme={appState.theme} />,
              testId: "align-bottom",
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) => {
              if (isTextElement(element) && element.containerId) {
                return element.verticalAlign;
              }
              const boundTextElement = getBoundTextElement(
                element,
                app.scene.getNonDeletedElementsMap(),
              );
              if (boundTextElement) {
                return boundTextElement.verticalAlign;
              }
              return null;
            },
            (element) =>
              isTextElement(element) ||
              getBoundTextElement(
                element,
                app.scene.getNonDeletedElementsMap(),
              ) !== null,
            (hasSelection) => (hasSelection ? null : VERTICAL_ALIGN.MIDDLE),
          )}
          onChange={(value) => {
            withCaretPositionPreservation(
              () => updateData(value),
              isCompact,
              !!appState.editingTextElement,
              data?.onPreventClose,
            );
          }}
        />
      </div>
    </fieldset>
  );
};
