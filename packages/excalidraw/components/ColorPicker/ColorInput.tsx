import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  COLOR_PALETTE,
  KEYS,
  POINTER_BUTTON,
  normalizeInputColor,
} from "@excalidraw/common";

import { getShortcutKey } from "../..//shortcut";
import { useAtom } from "../../editor-jotai";
import { t } from "../../i18n";
import { useApp, useEditorInterface } from "../App.context";
import { activeEyeDropperAtom } from "../EyeDropper";
import { eyeDropperIcon } from "../icons";

import { activeColorPickerSectionAtom } from "./colorPickerUtils";

import type { ColorPickerType } from "./colorPickerUtils";

export const ColorInput = ({
  color,
  onChange,
  label,
  colorPickerType,
  placeholder,
  excludedColors,
}: {
  color: string;
  onChange: (color: string) => void;
  label: string;
  colorPickerType: ColorPickerType;
  placeholder?: string;
  excludedColors?: readonly string[];
}) => {
  const app = useApp();
  const editorInterface = useEditorInterface();
  const [innerValue, setInnerValue] = useState(color);
  // set while the user has emptied the input; consumed when transparent is
  // applied, so it's applied once
  const pendingEmptyValueRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeSection, setActiveColorPickerSection] = useAtom(
    activeColorPickerSectionAtom,
  );

  useEffect(() => {
    setInnerValue(color);
  }, [color]);

  const changeColor = useCallback(
    (inputValue: string) => {
      const value = inputValue.toLowerCase().trim();
      const color = normalizeInputColor(value);
      pendingEmptyValueRef.current = value.length === 0;

      if (color) {
        onChange(color);
        setErrorMessage(null);
      } else if (value.length === 0) {
        setErrorMessage(null);
      } else if (/^#?[0-9a-f]+$/.test(value)) {
        setErrorMessage(t("colorPicker.invalidHexLength"));
      } else {
        setErrorMessage(t("colorPicker.invalidColor"));
      }
      setInnerValue(value);
    },
    [onChange],
  );

  // an emptied input means "no color", unless this picker doesn't offer
  // transparent (e.g. sticky notes, bucket fill)
  const applyPendingEmptyValue = useCallback(() => {
    if (!pendingEmptyValueRef.current) {
      return;
    }
    pendingEmptyValueRef.current = false;
    if (
      color &&
      color !== COLOR_PALETTE.transparent &&
      !excludedColors?.includes(COLOR_PALETTE.transparent)
    ) {
      onChange(COLOR_PALETTE.transparent);
    }
  }, [color, excludedColors, onChange]);

  const isEmpty = !innerValue;

  // clicking outside the picker (e.g. the canvas) closes it and can change
  // the selection before the input blurs, so apply the empty value on
  // pointerdown in the capture phase (as the text wysiwyg does)
  useEffect(() => {
    if (!isEmpty) {
      return;
    }
    const { ownerWindow } = app;

    const onPointerDown = (event: PointerEvent) => {
      // panning closes the picker without applying the edit (the blur that
      // follows would otherwise apply it), as the text wysiwyg does
      if (event.button === POINTER_BUTTON.WHEEL) {
        pendingEmptyValueRef.current = false;
        return;
      }
      const target = event.target;
      if (
        target instanceof ownerWindow.Element &&
        target.closest("[data-prevent-outside-click]")
      ) {
        // inside the picker, a click (e.g. on a swatch) picks the color
        // itself, unless it's on the input
        if (!target.matches(".color-picker-input")) {
          pendingEmptyValueRef.current = false;
        }
        return;
      }
      applyPendingEmptyValue();
    };

    ownerWindow.addEventListener("pointerdown", onPointerDown, {
      capture: true,
    });
    return () => {
      ownerWindow.removeEventListener("pointerdown", onPointerDown, {
        capture: true,
      });
    };
  }, [app, isEmpty, applyPendingEmptyValue]);

  const inputRef = useRef<HTMLInputElement>(null);
  const eyeDropperTriggerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, [activeSection]);

  const [eyeDropperState, setEyeDropperState] = useAtom(activeEyeDropperAtom);

  useEffect(() => {
    return () => {
      setEyeDropperState(null);
    };
  }, [setEyeDropperState]);

  return (
    <div className="color-picker__input-label-container">
      <div
        className={clsx("color-picker__input-label", {
          "has-error": errorMessage,
        })}
      >
        <div className="color-picker__input-hash">#</div>
        <input
          ref={activeSection === "hex" ? inputRef : undefined}
          style={{ border: 0, padding: 0 }}
          spellCheck={false}
          className="color-picker-input"
          aria-label={label}
          aria-invalid={!!errorMessage}
          onChange={(event) => {
            changeColor(event.target.value);
          }}
          value={(innerValue || "").replace(/^#/, "")}
          onBlur={() => {
            applyPendingEmptyValue();
            setInnerValue(color);
            setErrorMessage(null);
          }}
          tabIndex={-1}
          onFocus={() => setActiveColorPickerSection("hex")}
          onKeyDown={(event) => {
            if (event.key === KEYS.TAB) {
              return;
            } else if (event.key === KEYS.ESCAPE) {
              // cancel the edit so a later blur doesn't apply it
              pendingEmptyValueRef.current = false;
              setInnerValue(color);
              setErrorMessage(null);
              eyeDropperTriggerRef.current?.focus();
            }
            event.stopPropagation();
          }}
          placeholder={placeholder}
        />
        {/* TODO reenable on mobile with a better UX */}
        {editorInterface.formFactor !== "phone" && (
          <>
            <div
              style={{
                width: "1px",
                height: "1.25rem",
                backgroundColor: "var(--default-border-color)",
              }}
            />
            <div
              ref={eyeDropperTriggerRef}
              className={clsx("excalidraw-eye-dropper-trigger", {
                selected: eyeDropperState,
              })}
              onClick={() =>
                setEyeDropperState((s) =>
                  s
                    ? null
                    : {
                        keepOpenOnAlt: false,
                        onSelect: (color) => onChange(color),
                        colorPickerType,
                      },
                )
              }
              title={`${t(
                "labels.eyeDropper",
              )} — ${KEYS.I.toLocaleUpperCase()} or ${getShortcutKey("Alt")} `}
            >
              {eyeDropperIcon}
            </div>
          </>
        )}
      </div>
      {errorMessage && (
        <div className="color-picker__error-message" role="alert">
          {errorMessage}
        </div>
      )}
    </div>
  );
};
