import {
  StrictMode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ActionControl,
  ActionControlsProvider,
  CaptureUpdateAction,
  Excalidraw,
  newElementWith,
  Region,
  useCommand,
  useCommands,
  useEditorState,
  useExcalidrawAPI,
  useHistory,
  useProperty,
  useSelection,
} from "@excalidraw/excalidraw";

import "@excalidraw/excalidraw/index.css";

import type {
  ActionControls,
  ActionName,
  BuiltinActionName,
  PropertyName,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import "./styles.css";

const TOOLS = [
  "selection",
  "rectangle",
  "ellipse",
  "arrow",
  "freedraw",
  "text",
  "eraser",
] as const;

/** the toolbar's collapsed variant */
const TOOL_SYMBOLS: Record<typeof TOOLS[number], string> = {
  selection: "\u2196",
  rectangle: "\u25AD",
  ellipse: "\u25EF",
  arrow: "\u2192",
  freedraw: "\u270E",
  text: "T",
  eraser: "\u232B",
};

const COLORS = ["#1e1e1e", "#e03131", "#2f9e44", "#1971c2"];
const FILLS = ["transparent", "#ffc9c9", "#b2f2bb", "#a5d8ff"];

const FILLABLE_TYPES = ["rectangle", "ellipse", "diamond"];

// A host action. Once registered, it is a command like any built-in one:
// `useCommand("host:shuffleFill")` gives its label, its predicate as `enabled`,
// and runs it; the change lands in undo history.
const registerHostActions = (api: ExcalidrawImperativeAPI | null) => {
  api?.registerAction({
    name: "host:shuffleFill",
    label: "Shuffle fill",
    trackEvent: false,
    predicate: (elements, appState) =>
      elements.some(
        (element) =>
          appState.selectedElementIds[element.id] &&
          FILLABLE_TYPES.includes(element.type),
      ),
    perform: (elements, appState) => ({
      elements: elements.map((element) =>
        appState.selectedElementIds[element.id] &&
        FILLABLE_TYPES.includes(element.type)
          ? newElementWith(element, {
              backgroundColor:
                FILLS[1 + Math.floor(Math.random() * (FILLS.length - 1))],
              fillStyle: "solid",
            })
          : element,
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    }),
  });
};

// Color swatches for a style property. The property targets the selection,
// or the active tool's defaults when nothing is selected. It is hidden where
// it doesn't apply (e.g. fill for arrows), and has no value when the targeted
// elements differ.
const Swatches = ({
  name,
  colors,
}: {
  name: Extract<PropertyName, "strokeColor" | "backgroundColor">;
  colors: string[];
}) => {
  const property = useProperty(name);

  if (!property.isApplicable) {
    return null;
  }

  return (
    <div className="group" title={name}>
      {colors.map((color) => (
        <button
          key={color}
          className="swatch"
          title={color}
          aria-pressed={property.value === color}
          style={{ background: color }}
          onClick={() => property.set(color)}
        />
      ))}
      {property.mixed && <span className="hint">mixed</span>}
    </div>
  );
};

/** A button running a command. Enabled when the command's predicate passes. */
const CommandButton = ({ name }: { name: ActionName }) => {
  const command = useCommand(name);

  if (!command.available) {
    return null;
  }

  return (
    <button
      disabled={!command.enabled}
      title={command.shortcut}
      onClick={() => command.execute()}
    >
      {command.label}
    </button>
  );
};

/**
 * Placed into the top-center region (`collapse="render"`): shows symbols
 * instead of labels when the region runs out of room.
 */
const Toolbar = ({ collapsed }: { collapsed: boolean }) => {
  const excalidrawAPI = useExcalidrawAPI();
  const activeTool = useEditorState((state) => state.activeTool.type);
  const { canUndo, canRedo } = useHistory();
  const undo = useCommand("undo");
  const redo = useCommand("redo");

  return (
    <div className="bar" data-onboarding="toolbar">
      {TOOLS.map((type) => (
        <button
          key={type}
          title={type}
          aria-pressed={activeTool === type}
          onClick={() => excalidrawAPI?.setActiveTool({ type })}
        >
          {collapsed ? TOOL_SYMBOLS[type] : type}
        </button>
      ))}
      <button
        title={undo.label}
        disabled={!canUndo}
        onClick={() => undo.execute()}
      >
        {collapsed ? "\u21B6" : undo.label}
      </button>
      <button
        title={redo.label}
        disabled={!canRedo}
        onClick={() => redo.execute()}
      >
        {collapsed ? "\u21B7" : redo.label}
      </button>
    </div>
  );
};

const StyleBar = () => {
  const { selectedElements } = useSelection();
  const strokeWidth = useProperty("strokeWidth");

  return (
    <div className="bar">
      <span className="hint">{selectedElements.length} selected</span>
      <div className="group" data-onboarding="swatches">
        <Swatches name="strokeColor" colors={COLORS} />
        <Swatches name="backgroundColor" colors={FILLS} />
      </div>
      {/* the default UI's own control, reused as is */}
      {strokeWidth.isApplicable && (
        <div data-onboarding="stock-control">
          <ActionControl name="changeStrokeWidth" />
        </div>
      )}
      <div className="group" data-onboarding="command-buttons">
        <CommandButton name="group" />
        <CommandButton name="ungroup" />
        <CommandButton name="deleteSelectedElements" />
        <CommandButton name="host:shuffleFill" />
      </div>
    </div>
  );
};

// The default UI's own controls, recomposed: a properties panel made of the
// stock control of each action (`<ActionControl>`), laid out by the host.

/** A stock control, shown only where its style property applies. */
const PropertyControl = ({
  property,
  action,
}: {
  property: PropertyName;
  action: ActionName;
}) =>
  useProperty(property).isApplicable ? <ActionControl name={action} /> : null;

// tools that draw nothing, so have no style to preconfigure
const NON_DRAWING_TOOLS: readonly string[] = [
  "selection",
  "lasso",
  "eraser",
  "hand",
  "laser",
];

const PropertiesPanel = () => {
  const { selectedElements } = useSelection();
  const activeTool = useEditorState((state) => state.activeTool.type);
  // the align and distribute commands' own predicates (2+ and 3+ elements)
  const canAlign = useCommand("alignLeft").enabled;
  const canDistribute = useCommand("distributeHorizontally").enabled;
  const hasSelection = selectedElements.length > 0;

  // like the default UI: the selection's style, or the drawing tool's
  if (!hasSelection && NON_DRAWING_TOOLS.includes(activeTool)) {
    return null;
  }

  // placed into the center-right region only while it's shown; the region
  // bounds its height above the footer, and it scrolls down to `minHeight`
  // before it would collapse
  return (
    <Region area="center-right">
      <Region.Item minHeight={160}>
        <div className="panel properties" data-onboarding="properties">
          <PropertyControl property="strokeColor" action="changeStrokeColor" />
          <PropertyControl
            property="backgroundColor"
            action="changeBackgroundColor"
          />
          <PropertyControl property="fillStyle" action="changeFillStyle" />
          <PropertyControl property="strokeWidth" action="changeStrokeWidth" />
          <PropertyControl property="strokeStyle" action="changeStrokeStyle" />
          <PropertyControl property="roughness" action="changeSloppiness" />
          <PropertyControl property="roundness" action="changeRoundness" />
          <PropertyControl property="arrowType" action="changeArrowType" />
          <PropertyControl property="startArrowhead" action="changeArrowhead" />
          <PropertyControl property="fontFamily" action="changeFontFamily" />
          <PropertyControl property="fontSize" action="changeFontSize" />
          <PropertyControl property="textAlign" action="changeTextAlign" />
          <PropertyControl property="opacity" action="changeOpacity" />
          {hasSelection && (
            <fieldset>
              <legend>Layers</legend>
              <div className="buttonList">
                <ActionControl name="sendToBack" />
                <ActionControl name="sendBackward" />
                <ActionControl name="bringForward" />
                <ActionControl name="bringToFront" />
              </div>
            </fieldset>
          )}
          {canAlign && (
            <fieldset>
              <legend>Align</legend>
              <div className="buttonList">
                <ActionControl name="alignLeft" />
                <ActionControl name="alignHorizontallyCentered" />
                <ActionControl name="alignRight" />
                {canDistribute && (
                  <ActionControl name="distributeHorizontally" />
                )}
              </div>
              <div className="buttonList">
                <ActionControl name="alignTop" />
                <ActionControl name="alignVerticallyCentered" />
                <ActionControl name="alignBottom" />
                {canDistribute && <ActionControl name="distributeVertically" />}
              </div>
            </fieldset>
          )}
        </div>
      </Region.Item>
    </Region>
  );
};

const OPACITY_PRESETS = [25, 50, 75, 100];

/**
 * The host's replacement for the stock opacity slider: presets instead.
 * Like the stock controls, it reads and writes through `useProperty()`.
 */
const OpacityPresets = () => {
  const opacity = useProperty("opacity");

  return (
    <fieldset data-onboarding="override">
      <legend>Opacity</legend>
      <div className="presets">
        {OPACITY_PRESETS.map((value) => (
          <button
            key={value}
            aria-pressed={opacity.value === value}
            onClick={() => opacity.set(value)}
          >
            {value}%
          </button>
        ))}
      </div>
    </fieldset>
  );
};

// Swaps the stock control of an action for the host's, wherever
// `<ActionControl>` renders it: in the panel above, and in the default UI when
// it's on. Module scope, to keep it referentially stable.
const ACTION_CONTROLS: ActionControls = {
  changeOpacity: OpacityPresets,
};

// The stock commands the palette offers, by category. Commands that only open
// default UI (help dialog, stats, link popup, minimap, …) are left out: with
// `ui={false}` there is nothing for them to show.
const PALETTE_COMMANDS: {
  category: string;
  names: readonly (BuiltinActionName | "host:shuffleFill")[];
}[] = [
  {
    category: "Elements",
    names: [
      "group",
      "ungroup",
      "cut",
      "copy",
      "deleteSelectedElements",
      "duplicateSelection",
      "wrapSelectionInFrame",
      "copyStyles",
      "pasteStyles",
      "bringToFront",
      "bringForward",
      "sendBackward",
      "sendToBack",
      "alignTop",
      "alignBottom",
      "alignLeft",
      "alignRight",
      "alignVerticallyCentered",
      "alignHorizontallyCentered",
      "distributeHorizontally",
      "distributeVertically",
      "flipHorizontal",
      "flipVertical",
      "increaseFontSize",
      "decreaseFontSize",
      "toggleLinearEditor",
      "togglePolygon",
      "cropEditor",
      "toggleElementLock",
      "host:shuffleFill",
    ],
  },
  {
    category: "Editor",
    names: [
      "undo",
      "redo",
      "selectAll",
      "unlockAllElements",
      "zoomIn",
      "zoomOut",
      "resetZoom",
      "zoomToFit",
      "zoomToFitSelection",
      "gridMode",
      "objectsSnapMode",
      "viewMode",
      "toggleTheme",
    ],
  },
  {
    category: "Export",
    names: ["copyAsPng", "copyAsSvg", "saveFileToDisk"],
  },
];

// Commands without a predicate of their own, which run (and do nothing)
// without a selection. Like the default palette, offer them only with one.
const SELECTION_COMMANDS = new Set<ActionName>([
  "cut",
  "copy",
  "copyStyles",
  "pasteStyles",
  "bringToFront",
  "bringForward",
  "sendBackward",
  "sendToBack",
  "duplicateSelection",
  "flipHorizontal",
  "flipVertical",
  "increaseFontSize",
  "decreaseFontSize",
]);

const isPaletteShortcut = (event: KeyboardEvent) =>
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  (event.key === "/" || (event.shiftKey && event.key.toLowerCase() === "p"));

/**
 * One palette row. `useCommand()` gives everything a row shows: the label,
 * the icon, the shortcut and the toggle state.
 */
const PaletteItem = ({
  name,
  active,
  onHover,
  onRun,
}: {
  name: ActionName;
  active: boolean;
  onHover: () => void;
  onRun: () => void;
}) => {
  const command = useCommand(name);
  const ref = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (active) {
      ref.current?.scrollIntoView({ block: "nearest" });
    }
  }, [active]);

  return (
    <li
      ref={ref}
      role="option"
      aria-selected={active}
      onPointerMove={onHover}
      // keep the focus in the search field
      onPointerDown={(event) => event.preventDefault()}
      onClick={onRun}
    >
      <span className="icon">{command.icon}</span>
      <span className="label">{command.label}</span>
      {command.checked && <span className="hint">on</span>}
      {command.shortcut && <kbd>{command.shortcut}</kbd>}
    </li>
  );
};

/**
 * The open palette. `useCommands()` resolves every listed command at once,
 * for filtering: only registered commands whose predicate passes are offered.
 */
const PaletteDialog = ({ onClose }: { onClose: () => void }) => {
  const commands = useCommands();
  const { selectedElements } = useSelection();
  const viewModeEnabled = useEditorState((state) => state.viewModeEnabled);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = PALETTE_COMMANDS.map(({ category, names }) => ({
    category,
    names: names.filter((name) => {
      const meta = commands.getMeta(name);
      if (
        !meta ||
        !commands.isEnabled(name) ||
        // in view mode, the editor runs only commands declaring support for it
        (viewModeEnabled && meta.viewMode !== true) ||
        (SELECTION_COMMANDS.has(name) && !selectedElements.length)
      ) {
        return false;
      }
      const text = [commands.getLabel(name), category, ...meta.keywords]
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    }),
  })).filter((group) => group.names.length);
  const items = groups.flatMap((group) => group.names);
  const active = Math.min(activeIndex, items.length - 1);

  const run = (name: ActionName) => {
    onClose();
    // "commandPalette" as the source: like the default palette, the command
    // is refused in a non-interactive editor
    commands.execute(name, undefined, "commandPalette");
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // the palette is modal: keep keys from the editor's shortcuts
    event.stopPropagation();
    if (event.key === "Escape") {
      onClose();
    } else if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      items.length
    ) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((active + step + items.length) % items.length);
    } else if (event.key === "Enter" && items[active]) {
      event.preventDefault();
      run(items[active]);
    }
  };

  return (
    <div className="palette-backdrop" onPointerDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-label="Command palette"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <input
          autoFocus
          placeholder="Search commands…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
        />
        <ul role="listbox">
          {groups.map(({ category, names }) => (
            <li key={category} role="group" aria-label={category}>
              <div className="category">{category}</div>
              <ul>
                {names.map((name) => (
                  <PaletteItem
                    key={name}
                    name={name}
                    active={items[active] === name}
                    onHover={() => setActiveIndex(items.indexOf(name))}
                    onRun={() => run(name)}
                  />
                ))}
              </ul>
            </li>
          ))}
          {!items.length && <li className="hint">No matching commands</li>}
        </ul>
      </div>
    </div>
  );
};

/**
 * Toggled with Ctrl/Cmd + / or Ctrl/Cmd + Shift + P. Its trigger collapses to
 * an icon when the top-right region runs out of room.
 */
const CommandPalette = ({ collapsed }: { collapsed: boolean }) => {
  const [open, setOpen] = useState(false);
  const returnFocus = useRef<Element | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isPaletteShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        setOpen((open) => {
          if (!open) {
            returnFocus.current = document.activeElement;
          }
          return !open;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);

  useEffect(() => {
    // back to the canvas, so the editor's shortcuts work again
    if (!open && returnFocus.current instanceof HTMLElement) {
      returnFocus.current.focus();
      returnFocus.current = null;
    }
  }, [open]);

  return (
    <>
      <button
        className="bar palette-trigger"
        data-onboarding="palette"
        title="Commands (Ctrl/Cmd + /)"
        // leave the focus where it is (the canvas), to return it there
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          returnFocus.current = document.activeElement;
          setOpen(true);
        }}
      >
        {collapsed ? "\u2318" : "Commands"}
      </button>
      {open && <PaletteDialog onClose={() => setOpen(false)} />}
    </>
  );
};

// Onboarding hints, like the default UI's welcome screen: on an empty canvas,
// hand-drawn arrows point out which parts of this UI are Excalidraw's own and
// which the host built. Made by the host too, since the default UI's hints
// are laid out for its own UI.

type HintKind = "stock" | "custom" | "override";

type Hint = {
  /** the `data-onboarding` value of the element pointed at */
  target: string;
  kind: HintKind;
  title: string;
  api: string;
  /** the point pointed at, as fractions of the target's width and height */
  at: [number, number];
  /** where the label sits, relative to that point */
  offset: [number, number];
  /** which side of the label is at the offset: its start, center or end */
  align: "start" | "center" | "end";
};

const HINTS: Hint[] = [
  {
    target: "toolbar",
    kind: "custom",
    title: "Custom toolbar",
    api: "useEditorState · useHistory · <Region.Item collapse>",
    at: [0.3, 1],
    offset: [-60, 90],
    align: "center",
  },
  {
    target: "palette",
    kind: "custom",
    title: "Custom command palette, listing the stock commands",
    api: "useCommands · <Region.Item collapse>",
    at: [0, 0.5],
    offset: [-100, 50],
    align: "end",
  },
  {
    target: "swatches",
    kind: "custom",
    title: "Custom swatches",
    api: "useProperty",
    at: [0.5, 0],
    offset: [-50, -90],
    align: "center",
  },
  {
    target: "stock-control",
    kind: "stock",
    title: "Excalidraw's own control, reused as is",
    api: "<ActionControl>",
    at: [0.5, 0],
    offset: [0, -160],
    align: "center",
  },
  {
    target: "command-buttons",
    kind: "custom",
    title: "Custom buttons for stock and host commands",
    api: "useCommand · registerAction",
    at: [0.6, 0],
    offset: [40, -90],
    align: "center",
  },
  {
    target: "properties",
    kind: "stock",
    title: "Excalidraw's own controls, laid out by the host",
    api: "<ActionControl> · useProperty() · <Region.Item>",
    at: [0, 0.3],
    offset: [-90, 40],
    align: "end",
  },
  {
    target: "override",
    kind: "override",
    title: "A stock control, swapped for the host's",
    api: "<ActionControlsProvider>",
    at: [0, 0.5],
    offset: [-90, 40],
    align: "end",
  },
];

type Point = [number, number];

/** A hand-drawn-ish arrow: a bowed curve with an open head. */
const arrowPath = ([x1, y1]: Point, [x2, y2]: Point) => {
  const length = Math.hypot(x2 - x1, y2 - y1);
  // stop short of the target
  const [ex, ey] = [
    x2 - ((x2 - x1) / length) * 8,
    y2 - ((y2 - y1) / length) * 8,
  ];
  // bow the curve sideways
  const [cx, cy] = [
    (x1 + ex) / 2 - (ey - y1) * 0.2,
    (y1 + ey) / 2 + (ex - x1) * 0.2,
  ];
  const angle = Math.atan2(ey - cy, ex - cx);
  const head = (spread: number) =>
    `M ${ex - 11 * Math.cos(angle - spread)} ${
      ey - 11 * Math.sin(angle - spread)
    } L ${ex} ${ey}`;
  return `M ${x1} ${y1} Q ${cx} ${cy} ${ex} ${ey} ${head(0.5)} ${head(-0.5)}`;
};

/** Whether the scene has no elements, kept up to date. */
const useIsSceneEmpty = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const [isEmpty, setIsEmpty] = useState(true);

  useEffect(() => {
    if (!excalidrawAPI) {
      return;
    }
    const sync = () => setIsEmpty(!excalidrawAPI.getSceneElements().length);
    sync();
    return excalidrawAPI.onChange(sync);
  }, [excalidrawAPI]);

  return isEmpty;
};

type Rect = { left: number; top: number; width: number; height: number };

const OnboardingHints = () => {
  const isEmpty = useIsSceneEmpty();
  // what's shown (the properties panel, the bottom bar's controls) changes
  // with the tool and the selection: re-measure then
  const activeTool = useEditorState((state) => state.activeTool.type);
  const { selectedElements } = useSelection();
  const [measureCount, remeasure] = useReducer((count: number) => count + 1, 0);
  const ref = useRef<HTMLDivElement>(null);
  const [rects, setRects] = useState<Record<string, Rect>>({});

  // the targets render in the same commit, so they are laid out by now
  useLayoutEffect(() => {
    const overlay = ref.current?.getBoundingClientRect();
    const container = ref.current?.parentElement;
    if (!overlay || !container) {
      return;
    }
    const next: Record<string, Rect> = {};
    for (const { target } of HINTS) {
      const rect = container
        .querySelector(`[data-onboarding="${target}"]`)
        ?.getBoundingClientRect();
      // skip what's rendered but empty (e.g. swatches that don't apply)
      if (rect?.width && rect.height) {
        next[target] = {
          left: rect.left - overlay.left,
          top: rect.top - overlay.top,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    setRects((rects) =>
      JSON.stringify(rects) === JSON.stringify(next) ? rects : next,
    );
  }, [isEmpty, activeTool, selectedElements, measureCount]);

  useEffect(() => {
    // the targets resize as their content changes (e.g. the panel's controls)
    const observer = new ResizeObserver(remeasure);
    const container = ref.current?.parentElement;
    container
      ?.querySelectorAll("[data-onboarding]")
      .forEach((element) => observer.observe(element));
    window.addEventListener("resize", remeasure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", remeasure);
    };
  }, [isEmpty, rects]);

  if (!isEmpty) {
    return null;
  }

  const hints = HINTS.flatMap((hint) => {
    const rect = rects[hint.target];
    if (!rect) {
      return [];
    }
    const to: Point = [
      rect.left + rect.width * hint.at[0],
      rect.top + rect.height * hint.at[1],
    ];
    const from: Point = [to[0] + hint.offset[0], to[1] + hint.offset[1]];
    return [{ ...hint, from, to }];
  });

  return (
    <div ref={ref} className="onboarding">
      <svg>
        {hints.map(({ target, kind, from, to }) => (
          <path key={target} className={kind} d={arrowPath(from, to)} />
        ))}
      </svg>
      {hints.map(({ target, kind, title, api, from, align, offset }) => (
        <div
          key={target}
          className={`label ${kind} ${align}`}
          style={{
            left: from[0],
            top: from[1],
            // the label's `align` side at `from`, horizontally; vertically
            // its top, bottom or middle, by which way the arrow points
            transform: `translate(${
              { start: "0", center: "-50%", end: "-100%" }[align]
            }, ${offset[1] > 40 ? "4px" : offset[1] < -40 ? "-100%" : "-50%"})`,
          }}
        >
          <div className="title excalifont">{title}</div>
          <code>{api}</code>
        </div>
      ))}
      <div className="legend">
        <div className="excalifont">Headless Excalidraw</div>
        <ul>
          <li className="stock">Excalidraw&apos;s own UI, reused</li>
          <li className="custom">Built by the host</li>
          <li className="override">Stock, swapped by the host</li>
        </ul>
        <p>
          {!rects.properties &&
            "Pick a drawing tool for the properties panel. "}
          The hints go away once you draw.
        </p>
      </div>
    </div>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ActionControlsProvider controls={ACTION_CONTROLS}>
      <Excalidraw ui={false} onExcalidrawAPI={registerHostActions}>
        {/* placed into the editor's layout regions, which keep it clear of
            each other and of the editor edges — the same way the default UI
            places its own */}
        <Region area="top-center">
          <Region.Item collapse="render">
            {({ collapsed }) => <Toolbar collapsed={collapsed} />}
          </Region.Item>
        </Region>
        {/* the properties panel (center-right) hangs below it */}
        <Region area="top-right">
          <Region.Item collapse="render">
            {({ collapsed }) => <CommandPalette collapsed={collapsed} />}
          </Region.Item>
        </Region>
        <PropertiesPanel />
        <Region area="bottom-center">
          <Region.Item>
            <StyleBar />
          </Region.Item>
        </Region>
        <OnboardingHints />
      </Excalidraw>
    </ActionControlsProvider>
  </StrictMode>,
);
