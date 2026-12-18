import clsx from "clsx";
import {
  forwardRef,
  useRef,
  useImperativeHandle,
  useLayoutEffect,
  useState,
} from "react";

import { copyTextToSystemClipboard } from "../clipboard";

import { Button } from "./Button";
import { eyeIcon, eyeClosedIcon } from "./icons";

import "./TextField.scss";

import type { KeyboardEvent } from "react";

type TextFieldProps = {
  onChange?: (value: string) => void;
  onClick?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** called after a click on a readonly field copied its value */
  onCopy?: () => void;

  readonly?: boolean;
  fullWidth?: boolean;
  selectOnRender?: boolean;

  icon?: React.ReactNode;
  label?: string;
  "aria-label"?: string;
  className?: string;
  placeholder?: string;
  isRedacted?: boolean;
  type?: "text" | "search";
} & ({ value: string } | { defaultValue: string });

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
  (
    {
      onChange,
      label,
      "aria-label": ariaLabel,
      fullWidth,
      placeholder,
      readonly,
      selectOnRender,
      onKeyDown,
      onCopy,
      isRedacted = false,
      icon,
      className,
      type,
      ...rest
    },
    ref,
  ) => {
    const innerRef = useRef<HTMLInputElement | null>(null);

    useImperativeHandle(ref, () => innerRef.current!);

    useLayoutEffect(() => {
      if (selectOnRender) {
        // focusing first is needed because vitest/jsdom
        innerRef.current?.focus();
        innerRef.current?.select();
      }
    }, [selectOnRender]);

    // a readonly field selects its whole value when it gets focus, and on the
    // first click after that, which also copies it. Later clicks place the
    // caret as usual.
    const selectAllOnClickRef = useRef(true);

    const selectAll = () => {
      const input = innerRef.current;
      if (input) {
        input.focus();
        // backward, or Firefox scrolls to the end
        input.setSelectionRange(0, input.value.length, "backward");
        input.scrollLeft = 0;
      }
    };

    const copyValue = async () => {
      try {
        await copyTextToSystemClipboard(innerRef.current?.value ?? "");
        onCopy?.();
      } catch (error: any) {
        console.error(error);
      }
      // the execCommand fallback copies from a temporary textarea
      selectAll();
      selectAllOnClickRef.current = false;
    };

    const [isTemporarilyUnredacted, setIsTemporarilyUnredacted] =
      useState<boolean>(false);

    return (
      <div
        className={clsx("ExcTextField", className, {
          "ExcTextField--fullWidth": fullWidth,
          "ExcTextField--hasIcon": !!icon,
        })}
        onClick={() => {
          innerRef.current?.focus();
        }}
      >
        {icon}
        {label && <div className="ExcTextField__label">{label}</div>}
        <div
          className={clsx("ExcTextField__input", {
            "ExcTextField__input--readonly": readonly,
          })}
          onMouseDown={(event) => {
            if (readonly && event.button === 0 && selectAllOnClickRef.current) {
              // keep the browser from placing the caret
              event.preventDefault();
              selectAll();
              selectAllOnClickRef.current = false;
              copyValue();
            }
          }}
        >
          <input
            aria-label={ariaLabel}
            className={clsx({
              "is-redacted":
                "value" in rest &&
                rest.value &&
                isRedacted &&
                !isTemporarilyUnredacted,
            })}
            readOnly={readonly}
            value={"value" in rest ? rest.value : undefined}
            defaultValue={
              "defaultValue" in rest ? rest.defaultValue : undefined
            }
            placeholder={placeholder}
            ref={innerRef}
            onChange={(event) => onChange?.(event.target.value)}
            onKeyDown={onKeyDown}
            onFocus={readonly ? selectAll : undefined}
            onBlur={() => {
              selectAllOnClickRef.current = true;
            }}
            type={type}
          />
          {isRedacted && (
            <Button
              onSelect={() =>
                setIsTemporarilyUnredacted(!isTemporarilyUnredacted)
              }
              style={{ border: 0, userSelect: "none" }}
            >
              {isTemporarilyUnredacted ? eyeClosedIcon : eyeIcon}
            </Button>
          )}
        </div>
      </div>
    );
  },
);
