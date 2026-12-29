import React from "react";
import {
  isArrowElement,
  isTextElement,
  LinearElementEditor,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";
import { pointFrom, type LocalPoint } from "@excalidraw/math";

import {
  CommandPalette,
  Excalidraw,
  convertToExcalidrawElements,
} from "../../index";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { fireEvent, render, screen, waitFor } from "../test-utils";

const { h } = window;
const action = () => h.app.actionManager.actions.autoLayout;
const get = (id: string) => h.elements.find((el) => el.id === id)!;
type NodeSpec = {
  id: string;
  type: "rectangle" | "diamond" | "ellipse";
  x: number;
  y: number;
  width: number;
  height: number;
  label?: { text: string };
};
const node = (
  id: string,
  x: number,
  y: number,
  type: NodeSpec["type"] = "rectangle",
  width = 100,
  height = 100,
): NodeSpec => ({
  id,
  x,
  y,
  type,
  width,
  height,
  label: { text: id },
});
const setChart = (
  nodes: NodeSpec[],
  edges: [string, string, string][],
  outside = false,
) => {
  const arrows = edges.map(([id, start, end]) => {
    const a = nodes.find((n) => n.id === start)!;
    const b = nodes.find((n) => n.id === end)!;
    const x = a.x + a.width / 2;
    const y = a.y + a.height / 2;
    return {
      id,
      type: "arrow" as const,
      x,
      y,
      points: [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(b.x + b.width / 2 - x, b.y + b.height / 2 - y),
      ],
      start: { id: start },
      end: { id: end },
      roundness: null,
    };
  });
  API.updateScene({
    elements: convertToExcalidrawElements(
      [...nodes, ...arrows, ...(outside ? [node("outside", 1200, 900)] : [])],
      { regenerateIds: false },
    ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  select(...nodes.map((n) => n.id));
};
const select = (...ids: string[]) =>
  API.setSelectedElements(
    h.app.scene.getNonDeletedElements().filter((el) => ids.includes(el.id)),
  );
const available = () =>
  action().predicate!(h.elements, h.state, h.app.props, h.app);
const open = async () => {
  API.executeAction(action());
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Auto layout" }),
    ).toBeInTheDocument(),
  );
};
const applyButton = () => screen.getByRole("button", { name: "Apply layout" });
const ready = () =>
  waitFor(() => expect(applyButton()).toBeEnabled(), { timeout: 15000 });
const applyLayout = async () => {
  await ready();
  fireEvent.click(applyButton());
  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "Auto layout" }),
    ).not.toBeInTheDocument(),
  );
};
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const geometry = () =>
  h.elements.map((el) => ({
    id: el.id,
    x: round(el.x),
    y: round(el.y),
    width: round(el.width),
    height: round(el.height),
    ...(isArrowElement(el)
      ? {
          points: el.points.map((point) => point.map(round)),
          startBinding: el.startBinding,
          endBinding: el.endBinding,
        }
      : {}),
  }));

describe("ELK diagram layout preview", () => {
  beforeEach(async () => {
    await render(
      <Excalidraw handleKeyboardGlobally>
        <CommandPalette />
      </Excalidraw>,
    );
    setChart(
      [
        node("a", 300, 300),
        node("b", 0, 20, "rectangle", 150, 80),
        node("c", 400, 0, "diamond"),
        node("d", 150, 500, "ellipse"),
      ],
      [
        ["ab", "a", "b"],
        ["ac", "a", "c"],
        ["bd", "b", "d"],
        ["cd", "c", "d"],
      ],
      true,
    );
  });

  it("previews without changing the canvas and cancel preserves elements and history", async () => {
    const before = JSON.stringify(h.elements);
    const history = API.getUndoStack().length;
    await open();
    await ready();
    expect(
      screen.getByTestId("auto-layout-preview").querySelector("svg"),
    ).not.toBeNull();
    expect(JSON.stringify(h.elements)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(JSON.stringify(h.elements)).toBe(before);
    expect(API.getUndoStack()).toHaveLength(history);
  });

  it("applies exact preview as one undoable operation and preserves all bindings, labels and unrelated elements", async () => {
    const before = geometry();
    const history = API.getUndoStack().length;
    const outside = JSON.stringify(get("outside"));
    const originalLabel = h.elements.find(
      (el) => isTextElement(el) && el.containerId === "a",
    )!;
    const labelOffset = {
      x: originalLabel.x - get("a").x,
      y: originalLabel.y - get("a").y,
    };
    await open();
    await applyLayout();
    expect(get("a").x + get("a").width + 100).toBeLessThanOrEqual(
      get("b").x + 0.01,
    );
    expect(get("b").x + get("b").width + 100).toBeLessThanOrEqual(
      get("d").x + 0.01,
    );
    for (const [id, from, to] of [
      ["ab", "a", "b"],
      ["ac", "a", "c"],
      ["bd", "b", "d"],
      ["cd", "c", "d"],
    ]) {
      const edge = get(id);
      if (!isArrowElement(edge)) {
        throw new Error("expected arrow");
      }
      expect(edge.startBinding?.elementId).toBe(from);
      expect(edge.endBinding?.elementId).toBe(to);
    }
    expect(get(originalLabel.id).x - get("a").x).toBeCloseTo(labelOffset.x);
    expect(get(originalLabel.id).y - get("a").y).toBeCloseTo(labelOffset.y);
    expect(JSON.stringify(get("outside"))).toBe(outside);
    const after = geometry();
    expect(after).not.toEqual(before);
    expect(API.getUndoStack()).toHaveLength(history + 1);
    Keyboard.undo();
    expect(geometry()).toEqual(before);
    Keyboard.redo();
    expect(geometry()).toEqual(after);
  });

  it("supports vertical layout and compact spacing in the preview dialog", async () => {
    const before = JSON.stringify(h.elements);
    await open();
    fireEvent.change(screen.getByLabelText("Direction"), {
      target: { value: "vertical" },
    });
    fireEvent.change(screen.getByLabelText("Spacing"), {
      target: { value: "60" },
    });
    await ready();
    expect(JSON.stringify(h.elements)).toBe(before);
    await applyLayout();
    expect(get("b").y).toBeGreaterThanOrEqual(
      get("a").y + get("a").height + 59.99,
    );
    expect(get("d").y).toBeGreaterThan(get("b").y + get("b").height);
  });

  it("does not apply a stale preview after the scene changes", async () => {
    await open();
    await ready();
    API.updateElement(get("outside"), { x: 1300 });
    const afterExternalUpdate = JSON.stringify(h.elements);
    fireEvent.click(applyButton());
    expect(JSON.stringify(h.elements)).toBe(afterExternalUpdate);
    expect(get("outside").x).toBe(1300);
    expect(
      screen.getByRole("heading", { name: "Auto layout" }),
    ).toBeInTheDocument();
  });

  it("does not apply a preview after selection changes or view mode activates", async () => {
    await open();
    await ready();
    select("a");
    const before = JSON.stringify(h.elements);
    fireEvent.click(applyButton());
    expect(JSON.stringify(h.elements)).toBe(before);
    API.setAppState({ viewModeEnabled: true });
    fireEvent.click(applyButton());
    expect(JSON.stringify(h.elements)).toBe(before);
  });

  it("opens the preview dialog from the command palette", async () => {
    API.setAppState({ openDialog: { name: "commandPalette" } });
    const command = () =>
      Array.from(document.querySelectorAll(".command-item")).find(
        (item) => item.querySelector(".name")?.textContent === "Auto layout",
      );
    await waitFor(() => expect(command()).toBeDefined());
    fireEvent.click(command()!);
    await ready();
    expect(
      screen.getByRole("heading", { name: "Auto layout" }),
    ).toBeInTheDocument();
  });

  it.each(["a", "ab"])("rejects locked %s without mutation", (id) => {
    API.updateElement(get(id), { locked: true });
    const before = JSON.stringify(h.elements);
    expect(available()).toBe(false);
    API.executeAction(action());
    expect(JSON.stringify(h.elements)).toBe(before);
  });

  it("rejects external connections and isolated selected shapes", () => {
    select("a", "b");
    expect(available()).toBe(false);
    select("a", "b", "c", "d", "outside");
    expect(available()).toBe(false);
  });

  it("preserves a start-only arrowhead and uses its direction for ranking", async () => {
    setChart([node("a", 10, 40), node("b", 240, 40)], [["ab", "a", "b"]]);
    const initialArrow = get("ab");
    if (!isArrowElement(initialArrow)) {
      throw new Error("expected arrow");
    }
    API.updateElement(initialArrow, {
      startArrowhead: "arrow",
      endArrowhead: null,
    });
    await open();
    await applyLayout();
    const edge = get("ab");
    if (!isArrowElement(edge)) {
      throw new Error("expected arrow");
    }
    expect(edge.startArrowhead).toBe("arrow");
    expect(edge.endArrowhead).toBeNull();
    expect(edge.startBinding?.elementId).toBe("a");
    expect(edge.endBinding?.elementId).toBe("b");
    expect(get("b").x).toBeLessThan(get("a").x);
  });

  it("reapplying identical options is stable and does not add another undo step", async () => {
    await open();
    await applyLayout();
    const after = geometry();
    const history = API.getUndoStack().length;
    await open();
    await applyLayout();
    expect(geometry()).toEqual(after);
    expect(API.getUndoStack()).toHaveLength(history);
  });

  it("preserves a bound arrow's label and existing style", async () => {
    const elements = convertToExcalidrawElements(
      [
        node("start", 0, 0),
        node("end", 290, 80),
        {
          id: "edge",
          type: "arrow",
          x: 50,
          y: 50,
          points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(290, 80)],
          start: { id: "start" },
          end: { id: "end" },
          label: { text: "Yes" },
          strokeColor: "#e03131",
          strokeWidth: 2,
        },
      ],
      { regenerateIds: false },
    );
    API.setElements(elements);
    select("start", "end");
    const boundText = h.elements.find(
      (el) => isTextElement(el) && el.containerId === "edge",
    )!;
    await open();
    await applyLayout();
    expect(get("edge").strokeColor).toBe("#e03131");
    expect(get("edge").strokeWidth).toBe(2);
    const label = get(boundText.id);
    if (!isTextElement(label)) {
      throw new Error("expected label");
    }
    expect(label.text).toBe("Yes");
    expect(label.containerId).toBe("edge");
  });

  it("lays out independently connected components without merging their bindings", async () => {
    setChart(
      [
        node("x", 10, 10),
        node("y", 140, 50),
        node("u", 20, 240),
        node("v", 180, 200),
      ],
      [
        ["xy", "x", "y"],
        ["uv", "u", "v"],
      ],
    );
    expect(available()).toBe(true);
    await open();
    await applyLayout();
    for (const [id, from, to] of [
      ["xy", "x", "y"],
      ["uv", "u", "v"],
    ]) {
      const edge = get(id);
      if (!isArrowElement(edge)) {
        throw new Error("expected arrow");
      }
      expect(edge.startBinding?.elementId).toBe(from);
      expect(edge.endBinding?.elementId).toBe(to);
    }
  });

  it("routes a cycle and bypass edge without dropping any connection", async () => {
    setChart(
      [
        node("request", 560, 380, "rectangle", 180, 84),
        node("validate", 160, 540, "diamond", 170, 126),
        node("cache", 740, 120, "diamond", 170, 126),
        node("query", 380, 80, "rectangle", 180, 84),
        node("retry", 900, 460, "rectangle", 180, 84),
        node("respond", 120, 210, "ellipse", 170, 90),
        node("reject", 760, 560, "rectangle", 180, 84),
      ],
      [
        ["e0", "request", "validate"],
        ["e1", "validate", "cache"],
        ["e2", "validate", "reject"],
        ["e3", "cache", "query"],
        ["e4", "query", "retry"],
        ["e5", "retry", "query"],
        ["e6", "query", "respond"],
        ["e7", "cache", "respond"],
      ],
    );
    await open();
    fireEvent.change(screen.getByLabelText("Direction"), {
      target: { value: "vertical" },
    });
    await applyLayout();
    const map = h.app.scene.getNonDeletedElementsMap();
    const edges = h.elements.filter(isArrowElement);
    expect(edges).toHaveLength(8);
    for (const edge of edges) {
      expect(edge.startBinding).toBeTruthy();
      expect(edge.endBinding).toBeTruthy();
      const points = edge.points.map((_, i) =>
        LinearElementEditor.getPointAtIndexGlobalCoordinates(edge, i, map),
      );
      for (const n of h.elements.filter(
        (el) =>
          !isArrowElement(el) &&
          !isTextElement(el) &&
          el.id !== edge.startBinding!.elementId &&
          el.id !== edge.endBinding!.elementId,
      )) {
        for (let i = 1; i < points.length; i++) {
          for (let k = 1; k < 50; k++) {
            const x =
              points[i - 1][0] + ((points[i][0] - points[i - 1][0]) * k) / 50;
            const y =
              points[i - 1][1] + ((points[i][1] - points[i - 1][1]) * k) / 50;
            expect(
              x > n.x && x < n.x + n.width && y > n.y && y < n.y + n.height,
            ).toBe(false);
          }
        }
      }
    }
  });
});
