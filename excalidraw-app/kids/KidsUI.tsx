import {
  CaptureUpdateAction,
  useExcalidrawAPI,
  useExcalidrawStateValue,
} from "@excalidraw/excalidraw";
import {
  bucketFillIcon,
  CloseIcon,
  DiamondIcon,
  EllipseIcon,
  EraserIcon,
  FreedrawIcon,
  RectangleIcon,
} from "@excalidraw/excalidraw/components/icons";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import type { SceneBounds } from "@excalidraw/element";

import {
  getKidsStyle,
  KIDS_COLORS,
  KIDS_EXIT_HOLD_MS,
  KIDS_STYLE_KEYS,
  DEFAULT_KIDS_TOOL,
  isKidsDrawingTool,
  KIDS_TOOLS,
} from "./kidsConfig";

import { KidsPageActions } from "./KidsPageActions";
import { useKidsInputLock } from "./useKidsInputLock";
import { useKidsPageFit } from "./useKidsPageFit";
import { useKidsPageLock } from "./useKidsPageLock";

import "./KidsUI.scss";

import type { KidsColor, KidsTool } from "./kidsConfig";

// tabler-icons: brush
const PaintbrushIcon = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 21v-4a4 4 0 1 1 4 4h-4" />
    <path d="M21 3a16 16 0 0 0 -12.8 10.2" />
    <path d="M21 3a16 16 0 0 1 -10.2 12.8" />
    <path d="M10.6 9a9 9 0 0 1 4.4 4.4" />
  </svg>
);

const TOOL_ICONS: Record<KidsTool, React.ReactNode> = {
  pen: FreedrawIcon,
  paintbrush: PaintbrushIcon,
  rectangle: RectangleIcon,
  diamond: DiamondIcon,
  ellipse: EllipseIcon,
  bucketfill: bucketFillIcon,
  eraser: EraserIcon,
};

/** Has to be held for a while, so that kids don't leave by accident. */
const HoldToExitButton = ({ onExit }: { onExit: () => void }) => {
  const { t } = useI18n();
  const [isHolding, setIsHolding] = useState(false);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  useEffect(() => {
    if (!isHolding) {
      return;
    }
    const timer = window.setTimeout(
      () => onExitRef.current(),
      KIDS_EXIT_HOLD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isHolding]);

  const release = () => setIsHolding(false);

  return (
    <button
      type="button"
      className={clsx("kids-ui__exit", {
        "kids-ui__exit--holding": isHolding,
      })}
      style={
        { "--kids-exit-hold": `${KIDS_EXIT_HOLD_MS}ms` } as React.CSSProperties
      }
      title={t("kidsMode.exit")}
      aria-label={t("kidsMode.exit")}
      data-testid="kids-exit"
      onPointerDown={(event) => {
        if (event.button === 0) {
          setIsHolding(true);
        }
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          setIsHolding(true);
        }
      }}
      onKeyUp={release}
      onBlur={release}
    >
      <svg
        className="kids-ui__exit-ring"
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="24" cy="24" r="22" pathLength={1} />
      </svg>
      {CloseIcon}
    </button>
  );
};

export const KidsUI = ({
  page,
  tool,
  color,
  onToolChange,
  onColorChange,
  onExit,
}: {
  page: SceneBounds | null;
  tool: KidsTool;
  color: KidsColor;
  onToolChange: (tool: KidsTool) => void;
  onColorChange: (color: KidsColor) => void;
  onExit: () => void;
}) => {
  const { t } = useI18n();
  const excalidrawAPI = useExcalidrawAPI();
  const appState = useExcalidrawStateValue([...KIDS_STYLE_KEYS]);
  const lastDrawingToolRef = useRef<KidsTool>(DEFAULT_KIDS_TOOL);
  if (isKidsDrawingTool(tool)) {
    lastDrawingToolRef.current = tool;
  }

  const getToolLabel = (type: KidsTool) =>
    type === "pen" || type === "paintbrush"
      ? t(`kidsMode.${type}`)
      : t(`toolBar.${type}`);

  useKidsInputLock();
  useKidsPageLock();
  useKidsPageFit(page);

  // Also puts the style back when something else replaces it, e.g. the saved
  // drawing being loaded, or synced from another tab.
  useEffect(() => {
    if (!excalidrawAPI || !appState) {
      return;
    }
    const style = getKidsStyle(tool, color);
    if (KIDS_STYLE_KEYS.some((key) => appState[key] !== style[key])) {
      excalidrawAPI.updateScene({
        appState: style,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }, [excalidrawAPI, appState, tool, color]);

  return (
    <div className="kids-ui" data-testid="kids-ui">
      <HoldToExitButton onExit={onExit} />
      <KidsPageActions />
      <div className="kids-ui__toolbar">
        <div className="kids-ui__group" role="group">
          {KIDS_TOOLS.map((type) => (
            <button
              key={type}
              type="button"
              className="kids-ui__tool"
              title={getToolLabel(type)}
              aria-label={getToolLabel(type)}
              aria-pressed={tool === type}
              data-testid={`kids-tool-${type}`}
              onClick={() => onToolChange(type)}
            >
              {TOOL_ICONS[type]}
            </button>
          ))}
        </div>
        <div className="kids-ui__group" role="group">
          {KIDS_COLORS.map(({ name, value }) => (
            <button
              key={value}
              type="button"
              className="kids-ui__color"
              style={{ backgroundColor: value }}
              title={t(`colors.${name}`)}
              aria-label={t(`colors.${name}`)}
              aria-pressed={color === value}
              data-testid={`kids-color-${name}`}
              onClick={() => {
                onColorChange(value);
                // picking a color means wanting to draw with it
                if (tool === "eraser") {
                  onToolChange(lastDrawingToolRef.current);
                }
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
