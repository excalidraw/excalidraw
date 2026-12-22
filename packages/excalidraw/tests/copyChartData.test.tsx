import React from "react";
import { vi } from "vitest";

import { CaptureUpdateAction } from "@excalidraw/history";

import { Excalidraw } from "../index";
import { actionCopyChartData } from "../actions";
import {
  chartTableToTSV,
  renderSpreadsheet,
  tagChartElements,
  tryParseSpreadsheet,
} from "../charts";
import * as clipboardModule from "../clipboard";

import { act, render } from "./test-utils";

const { h } = window;

const parse = (text: string) => {
  const parsed = tryParseSpreadsheet(text);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  return parsed.data;
};

describe("chartTableToTSV", () => {
  it("keeps every cell as typed, headers included", () => {
    expect(chartTableToTSV("Month,Sales\nJan,40\nFeb,55")).toBe(
      "Month\tSales\nJan\t40\nFeb\t55",
    );
    expect(chartTableToTSV("Month;Sales;Costs\nJan;40;30")).toBe(
      "Month\tSales\tCosts\nJan\t40\t30",
    );
  });

  it("keeps a quoted cell with a comma as one cell", () => {
    expect(chartTableToTSV('Month,Sales\nJan,"1,200"\nFeb,800')).toBe(
      "Month\tSales\nJan\t1,200\nFeb\t800",
    );
  });

  it.each([
    ["one series", "Month\tSales\nJan\t40\nFeb\t55\nMar\t120"],
    ["two series", "Month;Sales;Costs\nJan;40;30\nFeb;55;45"],
    ["wide table", "Skill,Speed,Power,Aim\nA,5,4,2\nB,3,2,5"],
    ["no labels", "Sales\n40\n55"],
  ])("pastes back as the same chart data (%s)", (_, text) => {
    expect(parse(chartTableToTSV(text))).toEqual(parse(text));
  });
});

describe("copy chart data", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("copies the selected chart's table and shows a toast", async () => {
    const rawText = "Month,Sales\nJan,40\nFeb,55";
    const chart = tagChartElements(
      renderSpreadsheet("bar", parse(rawText), 0, 0, 0.5)!,
      { rawText, chartType: "bar", colorSeed: 0.5 },
      "chart1",
    );
    act(() => {
      h.app.updateScene({
        elements: chart,
        appState: {
          selectedElementIds: Object.fromEntries(
            chart.map((element) => [element.id, true]),
          ),
          selectedGroupIds: { chart1: true },
        },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    });
    const copy = vi
      .spyOn(clipboardModule, "copyTextToSystemClipboard")
      .mockResolvedValue(undefined);

    const result = await actionCopyChartData.perform(
      h.app.scene.getElementsIncludingDeleted(),
      h.state,
      null,
      h.app as any,
    );

    expect(copy).toHaveBeenCalledWith("Month\tSales\nJan\t40\nFeb\t55");
    expect(result && result.appState?.toast?.message).toMatch(/table/i);
    copy.mockRestore();
  });

  it("does nothing for ordinary shapes", async () => {
    const result = await actionCopyChartData.perform(
      h.app.scene.getElementsIncludingDeleted(),
      h.state,
      null,
      h.app as any,
    );
    expect(result).toBe(false);
  });
});
