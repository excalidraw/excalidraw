import React from "react";
import { act } from "@testing-library/react";

import {
  DEFAULT_GRID_DARKNESS,
  GRID_DARKNESS_STEP,
  MAX_GRID_DARKNESS,
  MIN_GRID_DARKNESS,
  STATS_PANELS,
} from "@excalidraw/common";

import { Excalidraw } from "../index";
import {
  actionDecreaseGridDarkness,
  actionGridStyleDots,
  actionGridStyleIsometric,
  actionGridStyleLines,
  actionGridStyleRuled,
  actionIncreaseGridDarkness,
} from "../actions";

import { API } from "./helpers/api";
import { UI } from "./helpers/ui";
import { render } from "./test-utils";

import type { Action } from "../actions/types";

const { h } = window;

const execute = (action: Action, value?: unknown) =>
  act(() => {
    h.app.actionManager.executeAction(action, "commandPalette", value);
  });

describe("grid settings", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw />);
  });

  it("sets the grid style", () => {
    API.setAppState({ gridModeEnabled: true });
    for (const [action, gridStyle] of [
      [actionGridStyleRuled, "ruled"],
      [actionGridStyleDots, "dots"],
      [actionGridStyleIsometric, "isometric"],
      [actionGridStyleLines, "lines"],
    ] as const) {
      execute(action);
      expect(h.state.gridStyle).toBe(gridStyle);
      expect(action.checked!(h.state)).toBe(true);
    }
  });

  it("steps the grid darkness, within bounds", () => {
    API.setAppState({ gridModeEnabled: true });
    expect(h.state.gridDarkness).toBe(DEFAULT_GRID_DARKNESS);
    execute(actionIncreaseGridDarkness);
    expect(h.state.gridDarkness).toBe(
      DEFAULT_GRID_DARKNESS + GRID_DARKNESS_STEP,
    );
    execute(actionDecreaseGridDarkness);
    execute(actionDecreaseGridDarkness);
    expect(h.state.gridDarkness).toBe(
      DEFAULT_GRID_DARKNESS - GRID_DARKNESS_STEP,
    );

    API.setAppState({ gridDarkness: MAX_GRID_DARKNESS - 1 });
    execute(actionIncreaseGridDarkness);
    expect(h.state.gridDarkness).toBe(MAX_GRID_DARKNESS);
    execute(actionIncreaseGridDarkness);
    expect(h.state.gridDarkness).toBe(MAX_GRID_DARKNESS);

    API.setAppState({ gridDarkness: MIN_GRID_DARKNESS + 1 });
    execute(actionDecreaseGridDarkness);
    execute(actionDecreaseGridDarkness);
    expect(h.state.gridDarkness).toBe(MIN_GRID_DARKNESS);
  });

  it("shows the grid's style, size and step in the properties panel", () => {
    API.setAppState({
      gridModeEnabled: true,
      stats: { open: true, panels: STATS_PANELS.generalStats },
    });
    const stats = UI.queryStats()!;
    const inputs = stats.querySelectorAll(".drag-input-container");
    expect(inputs).toHaveLength(2);
    expect(inputs[0].textContent).toContain("Grid size");
    expect(inputs[1].textContent).toContain("Grid step");
    // only the current style, as a button that goes on to the next one
    const getStyle = () =>
      UI.queryStats()!.querySelectorAll<HTMLElement>(
        "[data-testid='stats-grid-style']",
      );
    expect(getStyle()).toHaveLength(1);
    expect(getStyle()[0].dataset.gridStyle).toBe("lines");

    act(() => getStyle()[0].click());
    expect(h.state.gridStyle).toBe("dots");
    expect(getStyle()[0].dataset.gridStyle).toBe("dots");

    // and round again, after the last
    API.setAppState({ gridStyle: "isometric" });
    act(() => getStyle()[0].click());
    expect(h.state.gridStyle).toBe("lines");

    API.setAppState({ gridModeEnabled: false });
    expect(
      UI.queryStats()!.querySelectorAll(".drag-input-container"),
    ).toHaveLength(0);
  });
});
