import {
  CaptureUpdateAction,
  useExcalidrawAPI,
  useExcalidrawStateValue,
} from "@excalidraw/excalidraw";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import type { SceneBounds } from "@excalidraw/element";

import {
  getKidsStyle,
  KIDS_COLORS,
  KIDS_EXIT_HINT_MS,
  KIDS_EXIT_HOLD_MS,
  KIDS_STYLE_KEYS,
  DEFAULT_KIDS_TOOL,
  isKidsDrawingTool,
  KIDS_TOOLS,
} from "./kidsModeConfig";

import { HomeIcon, KIDS_TOOL_ICONS } from "./KidsModeIcons";
import { KidsModePageActions } from "./KidsModePageActions";
import { useKidsModeInputLock } from "./useKidsModeInputLock";
import { useKidsModePageFit } from "./useKidsModePageFit";
import { useKidsModePageLock } from "./useKidsModePageLock";

import "./KidsModeUI.scss";

import type { KidsColor, KidsHand, KidsTool } from "./kidsModeConfig";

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
      {HomeIcon}
    </button>
  );
};

/** Tells adults how to leave, for a moment. */
const ExitHint = () => {
  const { t } = useI18n();
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setIsVisible(false),
      KIDS_EXIT_HINT_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);

  return isVisible ? (
    <div className="kids-ui__exit-hint" role="status">
      {t("kidsMode.exitHint", { seconds: KIDS_EXIT_HOLD_MS / 1000 })}
    </div>
  ) : null;
};

export const KidsModeUI = ({
  page,
  hand,
  showExitHint,
  tool,
  color,
  onToolChange,
  onColorChange,
  onExit,
}: {
  page: SceneBounds | null;
  hand: KidsHand;
  showExitHint: boolean;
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

  useKidsModeInputLock();
  useKidsModePageLock();
  useKidsModePageFit(page);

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
    <div
      className={clsx("kids-ui", { "kids-ui--left-handed": hand === "left" })}
      data-testid="kids-ui"
    >
      <HoldToExitButton onExit={onExit} />
      {showExitHint && <ExitHint />}
      <div className="kids-ui__side">
        <KidsModePageActions />
        <div
          className="kids-ui__toolbar"
          style={{ "--kids-color": color } as React.CSSProperties}
        >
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
                {KIDS_TOOL_ICONS[type]}
              </button>
            ))}
          </div>
          <div className="kids-ui__group" role="group">
            {KIDS_COLORS.map(({ name, value }) => (
              <button
                key={value}
                type="button"
                className={clsx("kids-ui__color", {
                  "kids-ui__color--white": name === "white",
                })}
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
    </div>
  );
};
