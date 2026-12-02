import { DEFAULT_ELEMENT_PROPS } from "@excalidraw/common";
import { newElement } from "@excalidraw/element";

import type { Radians } from "@excalidraw/math";

import { getDefaultAppState } from "../../appState";
import { serializeAsJSON } from "../../data/json";
import * as restore from "../../data/restore";

describe("hexagon persistence", () => {
  it("round-trips a hexagon through serialize, parse and restoreElements", () => {
    const hexagon = newElement({
      type: "hexagon",
      x: 10,
      y: 20,
      width: 100,
      height: 60,
      angle: 0.5 as Radians,
      strokeColor: "#ff0000",
      backgroundColor: "#00ff00",
    });

    const json = serializeAsJSON([hexagon], getDefaultAppState(), {}, "local");
    const restored = restore.restoreElements(JSON.parse(json).elements, null);

    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      type: "hexagon",
      x: 10,
      y: 20,
      width: 100,
      height: 60,
      angle: 0.5,
      strokeColor: "#ff0000",
      backgroundColor: "#00ff00",
    });
  });

  it("restores partial hexagon input with defaults", () => {
    const [restored] = restore.restoreElements(
      [{ type: "hexagon", id: "h", x: 1, y: 2, width: 40, height: 20 }] as any,
      null,
    );

    expect(restored.type).toBe("hexagon");
    expect(restored.angle).toBe(0);
    expect(restored.strokeColor).toBe(DEFAULT_ELEMENT_PROPS.strokeColor);
    expect(restored.opacity).toBe(DEFAULT_ELEMENT_PROPS.opacity);
  });

  it("keeps the hexagon active tool in restoreAppState", () => {
    const appState = restore.restoreAppState(
      { activeTool: { type: "hexagon" } } as any,
      null,
    );

    expect(appState.activeTool.type).toBe("hexagon");
  });
});
