import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FONT_SIZES, VERTICAL_ALIGN } from "@excalidraw/common";

import type { FontFamily } from "@excalidraw/common";

import type {
  ElementsMap,
  TextAlign,
  VerticalAlign,
} from "@excalidraw/element/types";

import { t } from "../../i18n";
import {
  restoreCaretPosition,
  withCaretPositionPreservation,
} from "../../hooks/useTextEditorFocus";
import {
  useEditorDocument,
  useEditorElements,
  useEditorState,
  useGetEditorState,
  useProperty,
  useStylesPanelMode,
} from "../../headless";
import { FontPicker } from "../FontPicker/FontPicker";
import { RadioSelection } from "../../ui/RadioSelection";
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

import type { FontFamilyData } from "../../headless";

type TextControlProps = {
  data?: {
    /** keeps the compact panel's popover open while applying a change */
    onPreventClose?: () => void;
  };
};

export const FontSizeControl = ({ data }: TextControlProps) => {
  const isCompact = useStylesPanelMode() !== "full";
  const isEditingText = useEditorState((state) => !!state.editingTextElement);
  const property = useProperty("fontSize");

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
          value={property.value}
          onChange={(value) => {
            withCaretPositionPreservation(
              () => property.set(value),
              isCompact,
              isEditingText,
              data?.onPreventClose,
            );
          }}
        />
      </div>
    </fieldset>
  );
};

export const FontFamilyControl = () => {
  const appState = useEditorState();
  const elements = useEditorElements();
  const stylesPanelMode = useStylesPanelMode();
  const isCompact = stylesPanelMode !== "full";
  const editorDocument = useEditorDocument();
  const getEditorState = useGetEditorState();
  const property = useProperty("fontFamily");

  // WARN: `FontPicker`'s memo skips re-renders, so its handlers may be from an
  // older render than the state they must act on. They read it through these
  // refs and `getEditorState`, never through the render-scoped values
  const propertyRef = useRef(property);
  propertyRef.current = property;
  const isCompactRef = useRef(isCompact);
  isCompactRef.current = isCompact;

  const cachedElementsRef = useRef<ElementsMap>(new Map());
  const prevSelectedFontFamilyRef = useRef<FontFamily | null>(null);
  // relying on state batching as multiple `FontPicker` handlers could be called in rapid succession and we want to combine them
  const [batchedData, setBatchedData] = useState<FontFamilyData>({});
  const isUnmounted = useRef(true);
  const pendingRefreshRef = useRef(false);
  /** a hover preview is applied to the scene, and not taken back yet */
  const isPreviewAppliedRef = useRef(false);

  const refreshCachedElements = useCallback(
    (activeHoveredFontFamily?: FontFamily | null) => {
      if (isUnmounted.current) {
        return;
      }

      // a live hover mutation must not leak into the snapshot: a font load
      // settling mid-preview would make the later hover-leave reset
      // "restore" the merely-hovered family permanently. Defer to the
      // batched-data effect below, which runs once the hover clears.
      // Committed editor state lags the action by a React batch, so it's only
      // a fallback for callers not passing the hover state
      const hovered =
        activeHoveredFontFamily !== undefined
          ? activeHoveredFontFamily
          : getEditorState().currentHoveredFontFamily;
      if (hovered != null) {
        pendingRefreshRef.current = true;
        return;
      }

      propertyRef.current.meta.refreshSnapshot(cachedElementsRef.current);
    },
    [getEditorState],
  );

  const selectedFontFamily = useMemo(() => {
    if (batchedData.currentItemFontFamily) {
      return batchedData.currentItemFontFamily;
    }

    // popup opened, use cached elements
    if (
      batchedData.openPopup === "fontFamily" &&
      appState.openPopup === "fontFamily"
    ) {
      return property.meta.getValueFromSnapshot(cachedElementsRef.current);
    }

    // popup closed, use all elements
    if (!batchedData.openPopup && appState.openPopup !== "fontFamily") {
      return property.value;
    }

    // popup props are not in sync, hence we are in the middle of an update, so keeping the previous value we've had
    return prevSelectedFontFamilyRef.current;
    // recomputed on state & scene changes only (`property` is per-render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    batchedData.openPopup,
    batchedData.currentItemFontFamily,
    appState,
    elements,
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
      property.update(data);
      // the async font load path re-runs this from within the action once it
      // settles. Hover is passed explicitly - committed editor state still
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
        property.meta.relayoutSnapshotTexts(cachedElementsRef.current);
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

  const getResetData = (): FontFamilyData => ({
    currentHoveredFontFamily: null,
    cachedElements: new Map(cachedElementsRef.current),
    resetAll: true,
  });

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
      if (cachedElements.size && getEditorState().currentHoveredFontFamily) {
        propertyRef.current.update(getResetData());
        // a batched reset would only repeat this
        setBatchedData({});
      }
      cachedElements.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpened, getEditorState]);

  return (
    <>
      {stylesPanelMode === "full" && <legend>{t("labels.fontFamily")}</legend>}
      <FontPicker
        isOpened={isOpened}
        selectedFontFamily={selectedFontFamily}
        hoveredFontFamily={appState.currentHoveredFontFamily}
        topPicks={appState.fontTopPicks}
        compactMode={isCompact}
        onTopPicksChange={(fontTopPicks) => property.update({ fontTopPicks })}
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
          if (open) {
            // open, populate the cache from scratch
            cachedElementsRef.current =
              propertyRef.current.meta.snapshotTargetElements();

            setBatchedData((data) => ({
              ...data,
              openPopup: "fontFamily",
            }));
          } else {
            setBatchedData(getResetData());

            // Refocus text editor when font picker closes if we were editing text
            if (isCompactRef.current && getEditorState().editingTextElement) {
              restoreCaretPosition(null, editorDocument.ownerDocument); // Just refocus without saved position
            }
          }
        }}
      />
    </>
  );
};

export const TextAlignControl = ({ data }: TextControlProps) => {
  const isCompact = useStylesPanelMode() !== "full";
  const isEditingText = useEditorState((state) => !!state.editingTextElement);
  const property = useProperty("textAlign");

  return (
    <fieldset>
      <legend>{t("labels.textAlign")}</legend>
      <div className="buttonList">
        <RadioSelection<TextAlign | false>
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
          value={property.value}
          onChange={(value) => {
            withCaretPositionPreservation(
              () => property.set(value as TextAlign),
              isCompact,
              isEditingText,
              data?.onPreventClose,
            );
          }}
        />
      </div>
    </fieldset>
  );
};

export const VerticalAlignControl = ({ data }: TextControlProps) => {
  const isCompact = useStylesPanelMode() !== "full";
  const isEditingText = useEditorState((state) => !!state.editingTextElement);
  const theme = useEditorState((state) => state.theme);
  const property = useProperty("verticalAlign");

  return (
    <fieldset>
      <div className="buttonList">
        <RadioSelection<VerticalAlign | false>
          group="text-align"
          options={[
            {
              value: VERTICAL_ALIGN.TOP,
              text: t("labels.alignTop"),
              icon: <TextAlignTopIcon theme={theme} />,
              testId: "align-top",
            },
            {
              value: VERTICAL_ALIGN.MIDDLE,
              text: t("labels.centerVertically"),
              icon: <TextAlignMiddleIcon theme={theme} />,
              testId: "align-middle",
            },
            {
              value: VERTICAL_ALIGN.BOTTOM,
              text: t("labels.alignBottom"),
              icon: <TextAlignBottomIcon theme={theme} />,
              testId: "align-bottom",
            },
          ]}
          value={property.value}
          onChange={(value) => {
            withCaretPositionPreservation(
              () => property.set(value as VerticalAlign),
              isCompact,
              isEditingText,
              data?.onPreventClose,
            );
          }}
        />
      </div>
    </fieldset>
  );
};
