/**
 * PROTOTYPE (dev and Vercel previews only): switches how freedraw strokes are
 * drawn. The elements themselves don't change.
 */
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { isDevEnv } from "@excalidraw/common";
import {
  freedrawConfig,
  isFreeDrawElement,
  ShapeCache,
} from "@excalidraw/element";
import { copyTextToSystemClipboard } from "@excalidraw/excalidraw/clipboard";
import { useEffect, useLayoutEffect, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { FreedrawRecorder } from "./freedrawRecorder";

type FreedrawConfig = typeof freedrawConfig;

const ENGINES: { label: string; value: FreedrawConfig["engine"] }[] = [
  { label: "New", value: "new" },
  { label: "Old", value: "old" },
];

const PRECISIONS: { label: string; value: FreedrawConfig["decimals"] }[] = [
  { label: "Off", value: null },
  { label: "0.01", value: 2 },
  { label: "0.1", value: 1 },
  { label: "1", value: 0 },
];

/**
 * The browser in the T3 Code iPad app draws its bar on top of the page, and
 * `safe-area-inset-top` doesn't include it.
 */
const T3_BAR_HEIGHT = 88;

const PEN_SPEEDS: { label: string; value: FreedrawConfig["penSpeed"] }[] = [
  { label: "Predict", value: "predicted" },
  { label: "Fast", value: "fast" },
  { label: "Old", value: "old" },
];

const PEN_LIFT_CURLS: {
  label: string;
  value: FreedrawConfig["penLiftCurls"];
}[] = [
  { label: "Remove", value: "remove" },
  { label: "Keep", value: "keep" },
];

const TOP_BARS = [
  { label: "Off", value: false },
  { label: "T3 iPad", value: true },
];

/** a web view in an iPad app: unlike Safari, it doesn't name itself */
const isIPadWebView = () =>
  navigator.maxTouchPoints > 1 &&
  /iPad|Macintosh/.test(navigator.userAgent) &&
  !/Safari|Chrome/.test(navigator.userAgent);

export const isFreedrawDebugPanelEnabled = () =>
  isDevEnv() || window.location.hostname.endsWith(".vercel.app");

const BUTTON_STYLE = {
  minHeight: 32,
  padding: "0 10px",
  font: "inherit",
  border: 0,
  borderRadius: 6,
  cursor: "pointer",
  color: "inherit",
  background: "#ececf4",
} as const;

const ACTIVE_BUTTON_STYLE = {
  ...BUTTON_STYLE,
  color: "#fff",
  background: "#6965db",
} as const;

/** keeps keyboard shortcuts going to the editor */
const KEEP_FOCUS = {
  onPointerDown: (event: React.SyntheticEvent) => event.preventDefault(),
  onMouseDown: (event: React.SyntheticEvent) => event.preventDefault(),
};

const Options = <T,>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { label: string; value: T }[];
  value: T;
  onChange: (value: T) => void;
}) => (
  <div
    role="group"
    aria-label={label}
    style={{ display: "flex", alignItems: "center", gap: 6 }}
  >
    {label}:
    {options.map((option) => (
      <button
        key={option.label}
        aria-pressed={option.value === value}
        {...KEEP_FOCUS}
        onClick={() => onChange(option.value)}
        style={option.value === value ? ACTIVE_BUTTON_STYLE : BUTTON_STYLE}
      >
        {option.label}
      </button>
    ))}
  </div>
);

const getSelectedStrokes = (excalidrawAPI: ExcalidrawImperativeAPI) => {
  const { selectedElementIds } = excalidrawAPI.getAppState();
  return excalidrawAPI
    .getSceneElements()
    .filter(
      (element) => isFreeDrawElement(element) && selectedElementIds[element.id],
    );
};

/** Saves strokes, with what the pen reported, next to the dev server. */
const SendStrokes = ({
  excalidrawAPI,
}: {
  excalidrawAPI: ExcalidrawImperativeAPI;
}) => {
  const [recorder] = useState(() => new FreedrawRecorder(excalidrawAPI));
  const [selectedCount, setSelectedCount] = useState(0);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => recorder.start(), [recorder]);
  useEffect(
    () =>
      excalidrawAPI.onChange(() =>
        setSelectedCount(getSelectedStrokes(excalidrawAPI).length),
      ),
    [excalidrawAPI],
  );

  const send = async () => {
    const selected = getSelectedStrokes(excalidrawAPI);
    const elements = selected.length
      ? selected
      : excalidrawAPI.getSceneElements().filter(isFreeDrawElement).slice(-1);
    if (!elements.length) {
      setStatus("Draw something first");
      return;
    }

    const { zoom, scrollX, scrollY, offsetLeft, offsetTop, theme } =
      excalidrawAPI.getAppState();
    const strokes = elements.map((element) => ({
      element,
      // (none for strokes from before the page was loaded)
      recording: recorder.recordings.get(element.id) ?? null,
    }));
    const json = JSON.stringify({
      note,
      config: freedrawConfig,
      view: {
        zoom: zoom.value,
        scrollX,
        scrollY,
        offsetLeft,
        offsetTop,
        theme,
      },
      device: {
        userAgent: navigator.userAgent,
        devicePixelRatio: window.devicePixelRatio,
        width: window.innerWidth,
        height: window.innerHeight,
        maxTouchPoints: navigator.maxTouchPoints,
        // browsers only tell all pen samples to secure pages
        origin: window.location.origin,
        isSecureContext: window.isSecureContext,
        hasCoalescedEvents: "getCoalescedEvents" in PointerEvent.prototype,
        safeAreaTop: getComputedStyle(document.documentElement)
          .getPropertyValue("--sat")
          .trim(),
      },
      strokes,
    });
    const samples = strokes.reduce(
      (sum, { recording }) =>
        sum +
        (recording?.pointer.reduce(
          (count, { coalesced }) => count + Math.max(1, coalesced?.length ?? 0),
          0,
        ) ?? 0),
      0,
    );
    const summary = `${strokes.length} stroke${
      strokes.length === 1 ? "" : "s"
    }, ${samples ? `${samples} pen samples` : "no pen samples (redraw it?)"}`;

    setStatus("Sending…");
    try {
      const response = await fetch("/__freedraw-recordings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: json,
      });
      const saved = await response.text();
      // (hosts without the dev server may reply to anything with a page)
      if (!response.ok || !saved.endsWith(".json")) {
        throw new Error(saved);
      }
      setStatus(`Sent ✓ ${summary}`);
      setNote("");
    } catch {
      try {
        await copyTextToSystemClipboard(json);
        setStatus(`Couldn't send, copied instead: ${summary}`);
      } catch {
        setStatus("Couldn't send or copy");
      }
    }
  };

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "center",
        gap: 6,
      }}
    >
      <input
        type="text"
        aria-label="What's wrong"
        placeholder="What's wrong? (optional)"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        style={{
          width: 220,
          height: 32,
          boxSizing: "border-box",
          padding: "0 8px",
          // smaller text makes iPads zoom in on focus
          font: "16px system-ui",
          color: "inherit",
          background: "#fff",
          border: "1px solid #d0d0d7",
          borderRadius: 6,
          userSelect: "text",
          WebkitUserSelect: "text",
        }}
      />
      <button {...KEEP_FOCUS} onClick={send} style={ACTIVE_BUTTON_STYLE}>
        {selectedCount ? `Send ${selectedCount} selected` : "Send last stroke"}
      </button>
      {status && <span role="status">{status}</span>}
    </div>
  );
};

export const FreedrawDebugPanel = ({
  excalidrawAPI,
}: {
  excalidrawAPI: ExcalidrawImperativeAPI;
}) => {
  const [config, setConfig] = useState({ ...freedrawConfig });
  const [hasTopBar, setHasTopBar] = useState(isIPadWebView);

  useLayoutEffect(() => {
    const root = document.getElementById("root");
    if (!root || !hasTopBar) {
      return;
    }
    // start the whole app below the bar, which covers the safe area, too
    root.style.cssText = `position: fixed; inset: ${T3_BAR_HEIGHT}px 0 0; height: auto`;
    document.documentElement.style.setProperty("--sat", "0px");
    excalidrawAPI.refresh();

    return () => {
      root.style.cssText = "";
      document.documentElement.style.removeProperty("--sat");
      excalidrawAPI.refresh();
    };
  }, [hasTopBar, excalidrawAPI]);

  const update = (next: Partial<FreedrawConfig>) => {
    Object.assign(freedrawConfig, next);
    setConfig({ ...freedrawConfig });

    // everything cached for an element goes by the object: copies are drawn
    // anew, once the originals have no shape left to hand over
    excalidrawAPI.updateScene({
      elements: excalidrawAPI
        .getSceneElementsIncludingDeleted()
        .map((element) => {
          if (!isFreeDrawElement(element)) {
            return element;
          }
          ShapeCache.delete(element);
          return { ...element };
        }),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  };

  return (
    <div
      data-testid="freedraw-debug-panel"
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
        gap: "6px 16px",
        padding: "6px 10px",
        borderRadius: 8,
        font: "13px system-ui",
        whiteSpace: "nowrap",
        color: "#1b1b1f",
        background: "#fff",
        boxShadow: "0 0 0 1px #d0d0d7, 0 2px 8px #0002",
      }}
    >
      <Options
        label="Strokes"
        options={ENGINES}
        value={config.engine}
        onChange={(engine) => update({ engine })}
      />
      <Options
        label="Round points to"
        options={PRECISIONS}
        value={config.decimals}
        onChange={(decimals) => update({ decimals })}
      />
      <Options
        label="Pen speed"
        options={PEN_SPEEDS}
        value={config.penSpeed}
        onChange={(penSpeed) => {
          freedrawConfig.penSpeed = penSpeed;
          setConfig({ ...freedrawConfig });
        }}
      />
      <Options
        label="Curls when lifting"
        options={PEN_LIFT_CURLS}
        value={config.penLiftCurls}
        onChange={(penLiftCurls) => {
          freedrawConfig.penLiftCurls = penLiftCurls;
          setConfig({ ...freedrawConfig });
        }}
      />
      <Options
        label="Top bar"
        options={TOP_BARS}
        value={hasTopBar}
        onChange={setHasTopBar}
      />
      <SendStrokes excalidrawAPI={excalidrawAPI} />
    </div>
  );
};
