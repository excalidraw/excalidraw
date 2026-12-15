/**
 * PROTOTYPE (dev and Vercel previews only): switches how released freedraw
 * strokes end.
 */
import {
  STROKE_END_MODES,
  strokeEndConfig,
} from "@excalidraw/excalidraw/strokeEnd";
import { isDevEnv } from "@excalidraw/common";
import { useState } from "react";

const LABELS = { short: "Short (today)", jump: "Jump", animate: "Animate" };

export const isStrokeEndPanelEnabled = () =>
  isDevEnv() || window.location.hostname.endsWith(".vercel.app");

export const StrokeEndPanel = () => {
  const [config, setConfig] = useState({ ...strokeEndConfig });

  const update = (next: Partial<typeof strokeEndConfig>) => {
    Object.assign(strokeEndConfig, next);
    setConfig({ ...strokeEndConfig });
  };

  return (
    <div
      data-testid="stroke-end-panel"
      style={{
        position: "fixed",
        left: "50%",
        bottom: "calc(80px + env(safe-area-inset-bottom, 0px))",
        width: "max-content",
        maxWidth: "calc(100vw - 24px)",
        boxSizing: "border-box",
        flexWrap: "wrap",
        justifyContent: "center",
        pointerEvents: "auto",
        touchAction: "manipulation",
        userSelect: "none",
        transform: "translateX(-50%)",
        zIndex: 10,
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "6px 10px",
        borderRadius: 8,
        font: "13px system-ui",
        whiteSpace: "nowrap",
        color: "#1b1b1f",
        background: "#fff",
        boxShadow: "0 0 0 1px #d0d0d7, 0 2px 8px #0002",
      }}
    >
      Stroke end:
      {STROKE_END_MODES.map((mode) => (
        <button
          key={mode}
          aria-pressed={config.mode === mode}
          // keep keyboard shortcuts going to the editor
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => update({ mode })}
          style={{
            minHeight: 40,
            padding: "0 12px",
            font: "inherit",
            border: 0,
            borderRadius: 6,
            cursor: "pointer",
            color: config.mode === mode ? "#fff" : "inherit",
            background: config.mode === mode ? "#6965db" : "#ececf4",
          }}
        >
          {LABELS[mode]}
        </button>
      ))}
      <input
        type="range"
        aria-label="Duration"
        min={40}
        max={600}
        step={20}
        value={config.duration}
        disabled={config.mode !== "animate"}
        onChange={(event) => update({ duration: Number(event.target.value) })}
        onPointerUp={(event) => event.currentTarget.blur()}
        style={{ width: 130, height: 40, touchAction: "none" }}
      />
      <span style={{ width: 44 }}>{config.duration} ms</span>
    </div>
  );
};
