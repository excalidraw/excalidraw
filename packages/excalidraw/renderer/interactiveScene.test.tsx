import React from "react";
import { vi } from "vitest";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { act, render, unmountComponent } from "../tests/test-utils";

import { DEFAULT_SELECTION_COLOR } from "./helpers";

unmountComponent();

const { h } = window;

describe("interactiveScene group selection border color", () => {
  const captureDashedStrokeStyles = () => {
    const strokeStyles: Array<{
      strokeStyle: string | CanvasGradient | CanvasPattern;
      lineDash: number[];
    }> = [];

    const canvas = h.app.interactiveCanvas;
    const context = canvas?.getContext("2d");
    expect(context).toBeTruthy();

    const spy = vi.spyOn(context!, "strokeRect").mockImplementation(() => {
      strokeStyles.push({
        strokeStyle: context!.strokeStyle,
        lineDash: context!.getLineDash(),
      });
    });

    return { strokeStyles, spy };
  };

  it("uses primary selectionColor instead of black for a selected group on a dark background in light theme", async () => {
    const rect1 = API.createElement({
      type: "rectangle",
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      groupIds: ["group-1"],
    });
    const rect2 = API.createElement({
      type: "rectangle",
      x: 100,
      y: 10,
      width: 50,
      height: 50,
      groupIds: ["group-1"],
    });

    await render(
      <Excalidraw
        initialData={{
          elements: [rect1, rect2],
          appState: {
            theme: "light",
            viewBackgroundColor: "#1e1e1e",
          },
        }}
      />,
    );

    const { strokeStyles, spy } = captureDashedStrokeStyles();

    act(() => {
      h.app.setState({
        selectedGroupIds: { "group-1": true },
        selectedElementIds: { [rect1.id]: true, [rect2.id]: true },
      });
    });

    const dashedStrokes = strokeStyles.filter((s) => s.lineDash.length > 0);
    expect(dashedStrokes.length).toBeGreaterThan(0);
    expect(dashedStrokes.map((s) => s.strokeStyle)).toContain(
      DEFAULT_SELECTION_COLOR,
    );
    expect(dashedStrokes.map((s) => s.strokeStyle)).not.toContain("#000000");

    spy.mockRestore();
  });

  it("uses primary selectionColor for the editingGroupId border", async () => {
    const rect1 = API.createElement({
      type: "rectangle",
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      groupIds: ["group-1"],
    });
    const rect2 = API.createElement({
      type: "rectangle",
      x: 100,
      y: 10,
      width: 50,
      height: 50,
      groupIds: ["group-1"],
    });

    await render(
      <Excalidraw
        initialData={{
          elements: [rect1, rect2],
          appState: {
            theme: "light",
            viewBackgroundColor: "#1e1e1e",
          },
        }}
      />,
    );

    const { strokeStyles, spy } = captureDashedStrokeStyles();

    act(() => {
      h.app.setState({
        editingGroupId: "group-1",
        selectedElementIds: { [rect1.id]: true },
      });
    });

    const dashedStrokes = strokeStyles.filter((s) => s.lineDash.length > 0);
    expect(dashedStrokes.length).toBeGreaterThan(0);
    expect(dashedStrokes.map((s) => s.strokeStyle)).toContain(
      DEFAULT_SELECTION_COLOR,
    );

    spy.mockRestore();
  });

  it("keeps lockedSelectionColor for a locked group", async () => {
    const rect1 = API.createElement({
      type: "rectangle",
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      groupIds: ["group-1"],
      locked: true,
    });
    const rect2 = API.createElement({
      type: "rectangle",
      x: 100,
      y: 10,
      width: 50,
      height: 50,
      groupIds: ["group-1"],
      locked: true,
    });

    await render(
      <Excalidraw
        initialData={{
          elements: [rect1, rect2],
          appState: {
            theme: "light",
            viewBackgroundColor: "#1e1e1e",
          },
        }}
      />,
    );

    const { strokeStyles, spy } = captureDashedStrokeStyles();

    act(() => {
      h.app.setState({
        selectedGroupIds: { "group-1": true },
        selectedElementIds: { [rect1.id]: true, [rect2.id]: true },
      });
    });

    const dashedStrokes = strokeStyles.filter((s) => s.lineDash.length > 0);
    expect(dashedStrokes.length).toBeGreaterThan(0);
    expect(dashedStrokes.map((s) => s.strokeStyle)).toContain("#ced4da");
    expect(dashedStrokes.map((s) => s.strokeStyle)).not.toContain(
      DEFAULT_SELECTION_COLOR,
    );

    spy.mockRestore();
  });
});
