import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { EVENT, KEYS, cloneJSON } from "@excalidraw/common";

import { deepCopyElement } from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ElementsMap,
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import type { Scene } from "@excalidraw/element";

import { useApp, useExcalidrawSetAppState } from "../App.context";
import { InlineIcon } from "../InlineIcon";
import { hideTooltip, showTooltip } from "../Tooltip";

import { SMALLEST_DELTA } from "./utils";

import "./DragInput.scss";

import type { StatsInputProperty } from "./utils";
import type { AppState } from "../../types";

export type DragInputCallbackType<
  P extends StatsInputProperty,
  E = NonDeletedExcalidrawElement,
> = (props: {
  accumulatedChange: number;
  instantChange: number;
  originalElements: readonly E[];
  originalElementsMap: ElementsMap;
  shouldKeepAspectRatio: boolean;
  shouldChangeByStepSize: boolean;
  scene: Scene;
  nextValue?: number;
  property: P;
  originalAppState: AppState;
  setInputValue: (value: number) => void;
  app: ReturnType<typeof useApp>;
  setAppState: ReturnType<typeof useExcalidrawSetAppState>;
}) => void;

export type DragFinishedCallbackType<E = ExcalidrawElement> = (props: {
  app: ReturnType<typeof useApp>;
  setAppState: ReturnType<typeof useExcalidrawSetAppState>;
  originalElements: readonly E[] | null;
  originalAppState: AppState;
}) => void;

interface StatsDragInputProps<
  T extends StatsInputProperty,
  E = ExcalidrawElement,
> {
  label: string | React.ReactNode;
  icon?: React.ReactNode;
  value: number | "Mixed";
  elements: readonly E[];
  editable?: boolean;
  shouldKeepAspectRatio?: boolean;
  dragInputCallback: DragInputCallbackType<T, E>;
  property: T;
  scene: Scene;
  appState: AppState;
  /** how many px you need to drag to get 1 unit change */
  sensitivity?: number;
  dragFinishedCallback?: DragFinishedCallbackType;
  /** shown right after the value, i.e. "%". Not part of the input's value. */
  unit?: string;
  /** the value an emptied input stands for when confirmed (0 by default) */
  emptyValue?: number;
  /** called when the label (or icon) is clicked, rather than dragged */
  onLabelClick?: () => void;
  /** shown when the label (or icon) is hovered */
  tooltip?: string;
}

const StatsDragInput = <
  T extends StatsInputProperty,
  E extends ExcalidrawElement = ExcalidrawElement,
>({
  label,
  icon,
  dragInputCallback,
  value,
  elements,
  editable = true,
  shouldKeepAspectRatio,
  property,
  scene,
  appState,
  unit,
  emptyValue = 0,
  onLabelClick,
  tooltip,
  sensitivity = 1,
  dragFinishedCallback,
}: StatsDragInputProps<T, E>) => {
  const app = useApp();
  const ownerDocument = app.ownerDocument;
  const ownerWindow = app.ownerWindow;
  const setAppState = useExcalidrawSetAppState();
  const inputRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);

  const [inputValue, setInputValue] = useState(value.toString());

  const stateRef = useRef<{
    originalAppState: AppState;
    originalElements: readonly E[];
    lastUpdatedValue: string;
    updatePending: boolean;
  }>(null!);
  if (!stateRef.current) {
    stateRef.current = {
      originalAppState: cloneJSON(appState),
      originalElements: elements,
      lastUpdatedValue: inputValue,
      updatePending: false,
    };
  }

  useEffect(() => {
    const inputValue = value.toString();
    setInputValue(inputValue);
    stateRef.current.lastUpdatedValue = inputValue;
  }, [value]);

  const handleInputValue = (
    updatedValue: string,
    elements: readonly E[],
    appState: AppState,
  ) => {
    if (!stateRef.current.updatePending) {
      return false;
    }
    stateRef.current.updatePending = false;

    const parsed = updatedValue.trim() ? Number(updatedValue) : emptyValue;
    // Number.isFinite also rejects "Infinity"/"1e999", which `isNaN` lets
    // through — non-finite values corrupt element geometry (NaN/Infinity
    // don't survive the JSON round-trip on save)
    if (!Number.isFinite(parsed)) {
      setInputValue(value.toString());
      return;
    }

    const rounded = Number(parsed.toFixed(2));
    const original = Number(value);

    // only update when
    // 1. original was "Mixed" and we have a new value
    // 2. original was not "Mixed" and the difference between a new value and previous value is greater
    //    than the smallest delta allowed, which is 0.01
    // reason: idempotent to avoid unnecessary
    if (isNaN(original) || Math.abs(rounded - original) >= SMALLEST_DELTA) {
      stateRef.current.lastUpdatedValue = updatedValue;
      // a real snapshot (copies), like the pointer-drag path builds: the
      // callbacks derive gesture-start values from it — e.g. a sticky note's
      // width and its label's font ceiling — and the live map would already
      // carry the change they apply. A typed value is applied once, so the
      // scene at this point still is the original.
      const originalElementsMap: ElementsMap = new Map();
      for (const element of app.scene.getNonDeletedElements()) {
        originalElementsMap.set(element.id, deepCopyElement(element));
      }
      dragInputCallback({
        accumulatedChange: 0,
        instantChange: 0,
        originalElements: elements,
        originalElementsMap,
        shouldKeepAspectRatio: shouldKeepAspectRatio!!,
        shouldChangeByStepSize: false,
        scene,
        nextValue: rounded,
        property,
        originalAppState: appState,
        setInputValue: (value) => setInputValue(String(value)),
        app,
        setAppState,
      });
      app.syncActionResult({
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    }
  };

  const callbacksRef = useRef<
    Partial<{
      handleInputValue: typeof handleInputValue;
      onPointerEnd: (event: PointerEvent) => void;
      onPointerMove: (event: PointerEvent) => void;
    }>
  >({});
  callbacksRef.current.handleInputValue = handleInputValue;

  // make sure that clicking on canvas (which umounts the component)
  // updates current input value (blur isn't triggered)
  useEffect(() => {
    const input = inputRef.current;
    const callbacks = callbacksRef.current;
    return () => {
      const nextValue = input?.value;
      if (nextValue) {
        callbacks.handleInputValue?.(
          nextValue,
          stateRef.current.originalElements,
          stateRef.current.originalAppState,
        );
      }

      // generally not needed, but in case `pointerup` doesn't fire and
      // we don't remove the listeners that way, we should at least remove
      // on unmount
      ownerWindow.removeEventListener(
        EVENT.POINTER_MOVE,
        callbacks.onPointerMove!,
        false,
      );
      ownerWindow.removeEventListener(
        EVENT.POINTER_UP,
        callbacks.onPointerEnd!,
        false,
      );
      ownerWindow.removeEventListener(
        EVENT.POINTER_CANCEL,
        callbacks.onPointerEnd!,
        false,
      );
      if (callbacks.onPointerEnd) {
        ownerDocument.body.classList.remove("excalidraw-cursor-resize");
        callbacks.onPointerMove = undefined;
        callbacks.onPointerEnd = undefined;
      }
    };
  }, [
    // we need to track change of `editable` state as mount/unmount
    // because react doesn't trigger `blur` when a an input is blurred due
    // to being disabled (https://github.com/facebook/react/issues/9142).
    // As such, if we keep rendering disabled inputs, then change in selection
    // to an element that has a given property as non-editable would not trigger
    // blur/unmount and wouldn't update the value.
    editable,
    ownerDocument,
    ownerWindow,
  ]);

  if (!editable) {
    return null;
  }

  return (
    <div
      className={clsx("drag-input-container", !editable && "disabled")}
      data-testid={label}
    >
      <div
        className="drag-input-label"
        ref={labelRef}
        onPointerDown={(event) => {
          hideTooltip();
          if (inputRef.current && editable) {
            ownerDocument.body.classList.add("excalidraw-cursor-resize");

            let startValue = Number(inputRef.current.value);
            if (isNaN(startValue)) {
              startValue = 0;
            }

            let lastPointer: {
              x: number;
              y: number;
            } | null = null;

            let originalElementsMap: ElementsMap | null = app.scene
              .getNonDeletedElements()
              .reduce((acc: ElementsMap, element) => {
                acc.set(element.id, deepCopyElement(element));
                return acc;
              }, new Map());

            let originalElements: readonly E[] | null = elements.map(
              (element) => originalElementsMap!.get(element.id) as E,
            );

            const originalAppState: AppState = cloneJSON(appState);

            let accumulatedChange = 0;
            let stepChange = 0;
            let dragged = false;

            const onPointerMove = (event: PointerEvent) => {
              if (
                lastPointer &&
                originalElementsMap !== null &&
                originalElements !== null
              ) {
                const instantChange = event.clientX - lastPointer.x;

                if (instantChange !== 0) {
                  stepChange += instantChange;

                  if (Math.abs(stepChange) >= sensitivity) {
                    stepChange =
                      Math.sign(stepChange) *
                      Math.floor(Math.abs(stepChange) / sensitivity);

                    accumulatedChange += stepChange;
                    dragged = true;

                    dragInputCallback({
                      accumulatedChange,
                      instantChange: stepChange,
                      originalElements,
                      originalElementsMap,
                      shouldKeepAspectRatio: shouldKeepAspectRatio!!,
                      shouldChangeByStepSize: event.shiftKey,
                      property,
                      scene,
                      originalAppState,
                      setInputValue: (value) => setInputValue(String(value)),
                      app,
                      setAppState,
                    });

                    stepChange = 0;
                  }
                }
              }

              lastPointer = {
                x: event.clientX,
                y: event.clientY,
              };
            };

            const onPointerEnd = (event: PointerEvent) => {
              ownerWindow.removeEventListener(
                EVENT.POINTER_MOVE,
                onPointerMove,
                false,
              );

              app.syncActionResult({
                captureUpdate: CaptureUpdateAction.IMMEDIATELY,
              });

              // Notify implementors
              dragFinishedCallback?.({
                app,
                setAppState,
                originalElements,
                originalAppState,
              });

              lastPointer = null;
              accumulatedChange = 0;
              stepChange = 0;
              originalElements = null;
              originalElementsMap = null;

              ownerDocument.body.classList.remove("excalidraw-cursor-resize");

              ownerWindow.removeEventListener(
                EVENT.POINTER_UP,
                onPointerEnd,
                false,
              );
              ownerWindow.removeEventListener(
                EVENT.POINTER_CANCEL,
                onPointerEnd,
                false,
              );
              callbacksRef.current.onPointerMove = undefined;
              callbacksRef.current.onPointerEnd = undefined;

              if (!dragged && event.type === EVENT.POINTER_UP) {
                onLabelClick?.();
              }
            };

            callbacksRef.current.onPointerMove = onPointerMove;
            callbacksRef.current.onPointerEnd = onPointerEnd;

            ownerWindow.addEventListener(
              EVENT.POINTER_MOVE,
              onPointerMove,
              false,
            );
            ownerWindow.addEventListener(EVENT.POINTER_UP, onPointerEnd, false);
            ownerWindow.addEventListener(
              EVENT.POINTER_CANCEL,
              onPointerEnd,
              false,
            );
          }
        }}
        onPointerEnter={(event) => {
          if (labelRef.current) {
            labelRef.current.style.cursor = "ew-resize";
          }
          // (not while a button is down: on the way back from a drag)
          if (tooltip && !event.buttons) {
            showTooltip(event.currentTarget, tooltip, { delay: true });
          }
        }}
        onPointerLeave={hideTooltip}
      >
        {icon ? <InlineIcon icon={icon} /> : label}
      </div>
      <div className="drag-input-field">
        <input
          className="drag-input"
          autoComplete="off"
          spellCheck="false"
          onKeyDown={(event) => {
            if (editable) {
              const eventTarget = event.currentTarget;
              if (
                eventTarget instanceof ownerWindow.HTMLInputElement &&
                event.key === KEYS.ENTER
              ) {
                handleInputValue(eventTarget.value, elements, appState);
                app.focusContainer();
              }
            }
          }}
          ref={inputRef}
          value={inputValue}
          onChange={(event) => {
            stateRef.current.updatePending = true;
            setInputValue(event.target.value);
          }}
          onFocus={(event) => {
            event.target.select();
            stateRef.current.originalElements = elements;
            stateRef.current.originalAppState = cloneJSON(appState);
          }}
          onBlur={(event) => {
            if (!inputValue) {
              setInputValue(value.toString());
            } else if (editable) {
              handleInputValue(
                event.target.value,
                stateRef.current.originalElements,
                stateRef.current.originalAppState,
              );
            }
          }}
          disabled={!editable}
        />
        {unit && value !== "Mixed" && (
          // laid over the input: the (hidden) value pushes the unit past the
          // input's own text
          <div className="drag-input-unit" aria-hidden="true">
            <span>{inputValue}</span>
            {unit}
          </div>
        )}
      </div>
    </div>
  );
};

export default StatsDragInput;
