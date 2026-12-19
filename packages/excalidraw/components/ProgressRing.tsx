import React, { useEffect, useRef } from "react";

import { clamp } from "@excalidraw/math";

import { t } from "../i18n";

import { FilledButton } from "./FilledButton";

import "./ProgressRing.scss";

export type ProgressRingProps = {
  /** Fraction from 0 to 1. At 1, the ring finishes with a checkmark. */
  progress: number;
  /** Center glyph, typically an SVG using currentColor. */
  icon: React.ReactNode;
  /** Accessible name of the operation, e.g. "Uploading drawing". */
  label: string;
  /** Hide the numeric value from screen readers for simulated progress. */
  estimated?: boolean;
  /** Omit to show progress without a stop action. */
  onCancel?: (trigger: HTMLButtonElement) => void;
  cancelLabel?: string;
  successLabel?: string;
};

/**
 * Controlled toolbar indicator. Keep it mounted briefly at 1 for the checkmark.
 *
 * ```tsx
 * <Region area="top-right">
 *   <Region.Item>
 *     <ProgressRing
 *       icon={<UploadIcon />}
 *       label="Uploading drawing"
 *       progress={uploadProgress}
 *       successLabel="Uploaded"
 *       onCancel={cancelUpload}
 *     />
 *   </Region.Item>
 * </Region>
 * ```
 */
export const ProgressRing = ({
  progress,
  icon,
  label,
  estimated,
  onCancel,
  cancelLabel = t("buttons.cancel"),
  successLabel = label,
}: ProgressRingProps) => {
  const done = progress >= 1;
  // A fast operation can finish before the indicator is mounted.
  const started = useRef(!done);
  useEffect(() => {
    if (!done) {
      started.current = true;
    }
  }, [done]);
  const canCancel = !done && !!onCancel;
  const title = done ? successLabel : canCancel ? cancelLabel : label;
  const percent = Math.round(clamp(progress, 0, 1) * 100);
  const state = done
    ? started.current
      ? "success"
      : "quick-success"
    : canCancel
    ? "active"
    : "finishing";

  return (
    <>
      <FilledButton
        className={`exc-progress-ring exc-progress-ring--compact exc-progress-ring--${state}`}
        label={title}
        title={title}
        disabled={!canCancel}
        onClick={
          canCancel
            ? (event) => {
                onCancel(event.currentTarget as HTMLButtonElement);
              }
            : undefined
        }
      >
        <span className="exc-progress-ring__icon" aria-hidden>
          {icon}
        </span>
        <ProgressRingGraphic
          percent={percent}
          compact
          quickSuccess={state === "quick-success"}
        />
      </FilledButton>
      {!done && (
        <span
          className="exc-visually-hidden"
          role="progressbar"
          aria-label={label}
          aria-valuenow={estimated ? undefined : percent}
        />
      )}
      <span className="exc-visually-hidden" role="status">
        {done && successLabel}
      </span>
    </>
  );
};

// Shared with the filled PNG button in the export dialog.
export const ProgressRingGraphic = ({
  percent,
  compact = false,
  quickSuccess = false,
}: {
  percent: number;
  compact?: boolean;
  quickSuccess?: boolean;
}) => {
  const radius = compact ? 10.4 : 9;
  return (
    <svg
      className="exc-progress-ring__indicator"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {!quickSuccess && (
        <>
          <g className="exc-progress-ring__ring">
            <circle cx="12" cy="12" r={radius} opacity=".25" />
            <circle
              className="exc-progress-ring__arc"
              cx="12"
              cy="12"
              r={radius}
              transform="rotate(-90 12 12)"
              pathLength="100"
              strokeDasharray="100"
              strokeDashoffset={100 - percent}
            />
          </g>
          <rect
            className="exc-progress-ring__stop"
            x="8"
            y="8"
            width="8"
            height="8"
            rx="1.5"
            fill="currentColor"
            stroke="none"
          />
        </>
      )}
      <path
        className="exc-progress-ring__check"
        d="m5 12 4.5 4.5L19 7"
        pathLength="1"
        strokeDasharray="1"
      />
    </svg>
  );
};
