import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ActionControl,
  CaptureUpdateAction,
  Excalidraw,
  newElementWith,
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

const Toolbar = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const activeTool = useEditorState((state) => state.activeTool.type);
  const { canUndo, canRedo } = useHistory();
  const undo = useCommand("undo");
  const redo = useCommand("redo");

  return (
    <div className="bar top">
      {TOOLS.map((type) => (
        <button
          key={type}
          aria-pressed={activeTool === type}
          onClick={() => excalidrawAPI?.setActiveTool({ type })}
        >
          {type}
        </button>
      ))}
      <button disabled={!canUndo} onClick={() => undo.execute()}>
        {undo.label}
      </button>
      <button disabled={!canRedo} onClick={() => redo.execute()}>
        {redo.label}
      </button>
    </div>
  );
};

const StyleBar = () => {
  const { selectedElements } = useSelection();
  const strokeWidth = useProperty("strokeWidth");

  return (
    <div className="bar bottom">
      <span className="hint">{selectedElements.length} selected</span>
      <Swatches name="strokeColor" colors={COLORS} />
      <Swatches name="backgroundColor" colors={FILLS} />
      {/* the default UI's own control, reused as is */}
      {strokeWidth.isApplicable && <ActionControl name="changeStrokeWidth" />}
      <CommandButton name="group" />
      <CommandButton name="ungroup" />
      <CommandButton name="deleteSelectedElements" />
      <CommandButton name="host:shuffleFill" />
    </div>
  );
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

/** Toggled with Ctrl/Cmd + / or Ctrl/Cmd + Shift + P. */
const CommandPalette = () => {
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
        title="Ctrl/Cmd + /"
        // leave the focus where it is (the canvas), to return it there
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          returnFocus.current = document.activeElement;
          setOpen(true);
        }}
      >
        Commands
      </button>
      {open && <PaletteDialog onClose={() => setOpen(false)} />}
    </>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Excalidraw ui={false} onExcalidrawAPI={registerHostActions}>
      <Toolbar />
      <StyleBar />
      <CommandPalette />
    </Excalidraw>
  </StrictMode>,
);
