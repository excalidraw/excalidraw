import React from "react";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { ChartType } from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { actionEditChart } from "../actions";
import {
  getChartData,
  getSelectedChart,
  renderSpreadsheet,
  replaceChartElements,
  tagChartElements,
  tryParseSpreadsheet,
} from "../charts";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, render } from "./test-utils";

import type { ChartData } from "../charts";

const { h } = window;

const SALES = "Month\tSales\nJan\t40\nFeb\t55\nMar\t120";
const SALES_EDITED = "Month\tSales\nJan\t40\nFeb\t55\nMar\t90\nApr\t150";

const renderChart = (rawText: string, chartType: ChartType = "bar") => {
  const parsed = tryParseSpreadsheet(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  return renderSpreadsheet(chartType, parsed.data, 0, 0, 0.5)!;
};

const salesData: ChartData = {
  rawText: SALES,
  chartType: "bar",
  colorSeed: 0.5,
};

const nonDeleted = () => h.elements.filter((element) => !element.isDeleted);

describe("editable charts", () => {
  describe("storing and finding a chart", () => {
    it("puts a chart in one group and stores its data on every element", () => {
      const chart = tagChartElements(renderChart(SALES), salesData, "chart1");

      expect(chart.every((element) => element.groupIds[0] === "chart1")).toBe(
        true,
      );
      expect(chart.every((element) => getChartData(element))).toBe(true);
      expect(getChartData(chart[0])).toEqual(salesData);
    });

    it("finds the chart that a selection belongs to", () => {
      const chart = tagChartElements(renderChart(SALES), salesData, "chart1");
      const shape = API.createElement({ type: "rectangle" });

      expect(getSelectedChart(chart)).toEqual({
        groupId: "chart1",
        data: salesData,
      });
      // a single bar of the chart, e.g. while editing inside the group
      expect(getSelectedChart(chart.slice(-1))?.groupId).toBe("chart1");
      expect(getSelectedChart([...chart, shape])).toBe(null);
      expect(getSelectedChart([shape])).toBe(null);
      expect(getSelectedChart([])).toBe(null);
    });

    it("redraws a chart at the same corner, in the same groups", () => {
      const chart = tagChartElements(renderChart(SALES), salesData, "chart1")
        // moved somewhere and grouped with something else
        .map((element) => ({
          ...element,
          x: element.x + 300,
          y: element.y + 200,
          groupIds: [...element.groupIds, "outer"],
        }));
      const shape = API.createElement({ type: "rectangle", x: 900 });
      const result = replaceChartElements(
        [...chart, shape] as any,
        "chart1",
        renderChart(SALES_EDITED),
        { ...salesData, rawText: SALES_EDITED },
      )!;

      const oldIds = new Set(chart.map((element) => element.id));
      const left = (elements: readonly { x: number }[]) =>
        Math.min(...elements.map((element) => element.x));
      const top = (elements: readonly { y: number }[]) =>
        Math.min(...elements.map((element) => element.y));

      expect(
        result.elements
          .filter((element) => oldIds.has(element.id))
          .every((element) => element.isDeleted),
      ).toBe(true);
      expect(result.chartElements).toHaveLength(chart.length + 2);
      expect(left(result.chartElements)).toBeCloseTo(left(chart));
      expect(top(result.chartElements)).toBeCloseTo(top(chart));
      expect(
        result.chartElements.every(
          (element) =>
            element.groupIds[0] === "chart1" &&
            element.groupIds[1] === "outer" &&
            getChartData(element)?.rawText === SALES_EDITED,
        ),
      ).toBe(true);
      // the new chart takes the old one's place in the stacking order
      expect(result.elements.at(-1)!.id).toBe(shape.id);
      expect(
        result.elements.every((element) => typeof element.index === "string"),
      ).toBe(true);
    });
  });

  describe("in the editor", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    // inserted as its own undo step, like a pasted chart
    const insertSalesChart = () => {
      const chart = tagChartElements(renderChart(SALES), salesData, "chart1");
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
      return chart;
    };

    it("opens the data editor for a selected chart", () => {
      insertSalesChart();

      API.executeAction(actionEditChart);

      expect(h.state.openDialog).toEqual(
        expect.objectContaining({
          name: "charts",
          rawText: SALES,
          editing: { groupId: "chart1", chartType: "bar", colorSeed: 0.5 },
        }),
      );
    });

    it("isn't offered for ordinary shapes", () => {
      const shape = API.createElement({ type: "rectangle" });
      API.setElements([shape]);
      API.setAppState({ selectedElementIds: { [shape.id]: true } });

      expect(
        actionEditChart.predicate!(h.elements, h.state, {}, h.app as any),
      ).toBe(false);
    });

    it("redraws the chart from new data as one undo step", () => {
      const chart = insertSalesChart();

      act(() => {
        h.app.replaceChart("chart1", renderChart(SALES_EDITED), {
          ...salesData,
          rawText: SALES_EDITED,
        });
      });

      expect(nonDeleted()).toHaveLength(chart.length + 2);
      expect(getChartData(nonDeleted()[0])?.rawText).toBe(SALES_EDITED);
      expect(Object.keys(h.state.selectedElementIds)).toHaveLength(
        chart.length + 2,
      );

      Keyboard.undo();

      expect(
        nonDeleted()
          .map((element) => element.id)
          .sort(),
      ).toEqual(chart.map((element) => element.id).sort());
      expect(getChartData(nonDeleted()[0])?.rawText).toBe(SALES);
    });

    it("switches the chart type", () => {
      insertSalesChart();

      act(() => {
        h.app.replaceChart("chart1", renderChart(SALES, "line"), {
          ...salesData,
          chartType: "line",
        });
      });

      expect(getChartData(nonDeleted()[0])?.chartType).toBe("line");
      expect(nonDeleted().some((element) => element.type === "line")).toBe(
        true,
      );
    });
  });
});
