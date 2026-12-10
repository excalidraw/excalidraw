import React from "react";

import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { actionEditChart } from "../actions";
import {
  getChartData,
  renderSpreadsheet,
  tagChartElements,
  tryParseSpreadsheet,
} from "../charts";
import { VALUE_LABEL_GAP } from "../charts/charts.constants";
import { createValueLabel, formatChartValue } from "../charts/charts.helpers";

import { API } from "./helpers/api";
import { act, render } from "./test-utils";

import type { ChartData } from "../charts";

const { h } = window;

const SALES = "Month\tSales\nJan\t40\nFeb\t55\nMar\t120";
const SALES_COSTS =
  "Month\tSales\tCosts\nJan\t40\t30\nFeb\t55\t45\nMar\t120\t90";

const parse = (rawText: string) => {
  const parsed = tryParseSpreadsheet(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  return parsed.data;
};

const texts = (elements: readonly ExcalidrawElement[]) =>
  elements
    .filter(
      (element): element is ExcalidrawTextElement => element.type === "text",
    )
    .map((element) => element.text);

const valueTexts = (
  elements: readonly ExcalidrawElement[],
  values: readonly string[],
) =>
  elements.filter(
    (element): element is ExcalidrawTextElement =>
      element.type === "text" && values.includes(element.text),
  );

const centerX = (element: { x: number; width: number }) =>
  element.x + element.width / 2;

describe("chart value labels", () => {
  describe("formatChartValue", () => {
    it("shows whole numbers as they are", () => {
      expect(formatChartValue(40)).toBe("40");
      expect(formatChartValue(0)).toBe("0");
      expect(formatChartValue(-12)).toBe("-12");
    });

    it("rounds other numbers to at most 2 decimals", () => {
      expect(formatChartValue(1.5)).toBe("1.5");
      expect(formatChartValue(3.14159)).toBe("3.14");
      expect(formatChartValue(2.999)).toBe("3");
    });
  });

  describe("createValueLabel", () => {
    it("centres the label just above the given edge", () => {
      const label = createValueLabel(55, 100, 200);

      expect(label.text).toBe("55");
      expect(centerX(label)).toBeCloseTo(100);
      expect(label.y + label.height + VALUE_LABEL_GAP).toBeCloseTo(200);
    });

    it("can put the label just below the edge", () => {
      const label = createValueLabel(45, 100, 200, undefined, true);

      expect(centerX(label)).toBeCloseTo(100);
      expect(label.y).toBeCloseTo(200 + VALUE_LABEL_GAP);
    });
  });

  describe("bar charts", () => {
    it("has no value labels unless asked", () => {
      const chart = renderSpreadsheet("bar", parse(SALES), 0, 0, 0.5)!;

      expect(texts(chart)).not.toContain("40");
      expect(texts(chart)).not.toContain("55");
    });

    it("puts each value just above its bar", () => {
      const chart = renderSpreadsheet(
        "bar",
        parse(SALES),
        0,
        0,
        0.5,
        undefined,
        {
          showValues: true,
        },
      )!;
      const labels = valueTexts(chart, ["40", "55", "120"]);
      // "120" is also an axis label, so look for the one sitting on a bar
      const rectangles = chart.filter(
        (element) => element.type === "rectangle",
      );

      for (const value of ["40", "55", "120"]) {
        const label = labels.find(
          (text) =>
            text.text === value &&
            rectangles.some(
              (bar) =>
                Math.abs(centerX(bar) - centerX(text)) < 0.5 &&
                Math.abs(text.y + text.height + VALUE_LABEL_GAP - bar.y) < 0.5,
            ),
        );
        expect(label).toBeDefined();
      }
    });

    it("labels every bar of every series", () => {
      const chart = renderSpreadsheet(
        "bar",
        parse(SALES_COSTS),
        0,
        0,
        0.5,
        undefined,
        { showValues: true },
      )!;
      const plain = renderSpreadsheet("bar", parse(SALES_COSTS), 0, 0, 0.5)!;

      expect(chart.length - plain.length).toBe(6);
      for (const value of ["40", "55", "30", "45", "90"]) {
        expect(texts(chart)).toContain(value);
      }
    });
  });

  describe("line charts", () => {
    it("labels the top point of each column above and the others below", () => {
      const chart = renderSpreadsheet(
        "line",
        parse(SALES_COSTS),
        0,
        0,
        0.5,
        undefined,
        { showValues: true },
      )!;
      const plain = renderSpreadsheet("line", parse(SALES_COSTS), 0, 0, 0.5)!;
      const dots = chart.filter((element) => element.type === "ellipse");

      expect(chart.length - plain.length).toBe(6);

      const dotUnder = (text: ExcalidrawTextElement) =>
        dots.find(
          (dot) =>
            Math.abs(centerX(dot) - centerX(text)) < 0.5 &&
            Math.abs(text.y + text.height + VALUE_LABEL_GAP - dot.y) < 0.5,
        );
      const dotOver = (text: ExcalidrawTextElement) =>
        dots.find(
          (dot) =>
            Math.abs(centerX(dot) - centerX(text)) < 0.5 &&
            Math.abs(dot.y + dot.height + VALUE_LABEL_GAP - text.y) < 0.5,
        );

      // Sales is the higher series in every month
      for (const value of ["40", "55"]) {
        const [label] = valueTexts(chart, [value]);
        expect(dotUnder(label)).toBeDefined();
      }
      for (const value of ["30", "45", "90"]) {
        const [label] = valueTexts(chart, [value]);
        expect(dotOver(label)).toBeDefined();
      }
    });
  });

  describe("in the editor", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("remembers the setting so the data editor opens with it on", () => {
      const data: ChartData = {
        rawText: SALES,
        chartType: "bar",
        colorSeed: 0.5,
        showValues: true,
      };
      const chart = tagChartElements(
        renderSpreadsheet("bar", parse(SALES), 0, 0, 0.5, undefined, {
          showValues: true,
        })!,
        data,
        "chart1",
      );
      expect(getChartData(chart[0])?.showValues).toBe(true);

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

      API.executeAction(actionEditChart);

      expect(h.state.openDialog).toEqual(
        expect.objectContaining({
          name: "charts",
          editing: expect.objectContaining({
            groupId: "chart1",
            showValues: true,
          }),
        }),
      );
    });
  });
});
