import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  ActionControl,
  CaptureUpdateAction,
  Excalidraw,
  newElementWith,
  useCommand,
  useEditorState,
  useExcalidrawAPI,
  useHistory,
  useProperty,
  useSelection,
} from "@excalidraw/excalidraw";

import "@excalidraw/excalidraw/index.css";

import type { ActionName, PropertyName } from "@excalidraw/excalidraw";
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Excalidraw ui={false} onExcalidrawAPI={registerHostActions}>
      <Toolbar />
      <StyleBar />
    </Excalidraw>
  </StrictMode>,
);
