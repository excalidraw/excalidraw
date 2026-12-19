import clsx from "clsx";
import React, { forwardRef, useState } from "react";

import { isPromiseLike } from "@excalidraw/common";

import { AbortError } from "../errors";

import Spinner from "./Spinner";
import { tablerCheckIcon } from "./icons";

import "./FilledButton.scss";

export type ButtonVariant = "filled" | "outlined" | "icon";
export type ButtonColor =
  | "primary"
  | "danger"
  | "warning"
  | "muted"
  | "success";
export type ButtonSize = "medium" | "large";

export type FilledButtonProps = {
  label?: string;
  title?: string;
  autoFocus?: boolean;

  children?: React.ReactNode;
  onClick?: (event: React.MouseEvent) => void;
  status?: null | "loading" | "success";

  variant?: ButtonVariant;
  color?: ButtonColor;
  size?: ButtonSize;
  className?: string;
  fullWidth?: boolean;

  icon?: React.ReactNode;
  disabled?: boolean;
};

export const FilledButton = forwardRef<HTMLButtonElement, FilledButtonProps>(
  (
    {
      children,
      icon,
      onClick,
      label,
      title,
      autoFocus,
      variant = "filled",
      color = "primary",
      size = "medium",
      fullWidth,
      className,
      status,
      disabled,
    },
    ref,
  ) => {
    const [isLoading, setIsLoading] = useState(false);

    const _onClick = async (event: React.MouseEvent) => {
      const ret = onClick?.(event);

      if (isPromiseLike(ret)) {
        // delay loading state to prevent flicker in case of quick response
        const timer = window.setTimeout(() => {
          setIsLoading(true);
        }, 50);
        try {
          await ret;
        } catch (error: any) {
          if (!(error instanceof AbortError)) {
            throw error;
          } else {
            console.warn(error);
          }
        } finally {
          clearTimeout(timer);
          setIsLoading(false);
        }
      }
    };

    const _status = isLoading ? "loading" : status;
    color = _status === "success" ? "success" : color;

    return (
      <button
        className={clsx(
          "exc-button",
          `exc-button--color-${color}`,
          `exc-button--variant-${variant}`,
          `exc-button--size-${size}`,
          `exc-button--status-${_status}`,
          { "exc-button--full-width": fullWidth },
          className,
        )}
        onClick={_onClick}
        type="button"
        aria-label={label}
        title={title}
        autoFocus={autoFocus}
        ref={ref}
        disabled={disabled || _status === "loading" || _status === "success"}
      >
        <div className="exc-button__contents">
          {_status === "loading" ? (
            <Spinner className="exc-button__status-icon" />
          ) : (
            _status === "success" && (
              <div className="exc-button__status-icon">{tablerCheckIcon}</div>
            )
          )}
          {icon && (
            <div className="exc-button__icon" aria-hidden>
              {icon}
            </div>
          )}
          {variant !== "icon" && (children ?? label)}
        </div>
      </button>
    );
  },
);
