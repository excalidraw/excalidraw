/**
 * Editable charts: a chart keeps the table it was made from, so it can be
 * edited and redrawn in place instead of being pasted again.
 *
 * Every element of a chart is put in one group (its innermost group) and
 * carries the chart's data in `customData.chart`: the raw table text, the
 * chart type and the color seed. Pasting and duplicating give a chart new
 * group ids, so a chart is found by its elements' innermost group rather
 * than by a stored id; a copied chart stays editable on its own.
 */
import { randomId } from "@excalidraw/common";
import {
  getCommonBounds,
  newElementWith,
  syncInvalidIndices,
} from "@excalidraw/element";

import { splitSpreadsheetText } from "./charts.parse";

import type {
  ChartType,
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";

export type ChartData = {
  /** the table as pasted or last edited, parsed with `tryParseSpreadsheet` */
  rawText: string;
  chartType: ChartType;
  colorSeed: number;
};

const CHART_DATA_KEY = "chart";

export const getChartData = (element: ExcalidrawElement): ChartData | null => {
  const data = element.customData?.[CHART_DATA_KEY];
  return data &&
    typeof data.rawText === "string" &&
    typeof data.chartType === "string" &&
    typeof data.colorSeed === "number"
    ? data
    : null;
};

/**
 * A chart's table as tab-separated text, with every cell (headers included)
 * as it was typed. Spreadsheets split it into cells when pasted, and pasting
 * it onto the canvas makes the same chart.
 */
export const chartTableToTSV = (rawText: string) =>
  splitSpreadsheetText(rawText)
    .map((row) => row.map((cell) => cell.replace(/[\t\r\n]+/g, " ")).join("\t"))
    .join("\n");

/** puts a freshly rendered chart in its own group and stores its data */
export const tagChartElements = <T extends ExcalidrawElement>(
  elements: readonly T[],
  data: ChartData,
  groupId: string = randomId(),
): T[] =>
  elements.map((element) => ({
    ...element,
    groupIds: [groupId, ...element.groupIds],
    customData: { ...element.customData, [CHART_DATA_KEY]: data },
  }));

const isChartElement = (element: ExcalidrawElement, groupId: string) =>
  !element.isDeleted &&
  element.groupIds[0] === groupId &&
  !!getChartData(element);

/** the chart that every selected element belongs to, if there is one */
export const getSelectedChart = (
  selectedElements: readonly ExcalidrawElement[],
): { groupId: string; data: ChartData } | null => {
  const [first] = selectedElements;
  const groupId = first?.groupIds[0];
  const data = first && getChartData(first);
  if (
    !groupId ||
    !data ||
    !selectedElements.every((element) => isChartElement(element, groupId))
  ) {
    return null;
  }
  return { groupId, data };
};

export const getChartElements = (
  elements: readonly ExcalidrawElement[],
  groupId: string,
) => elements.filter((element) => isChartElement(element, groupId));

/**
 * Replaces a chart with a redrawn one: the new elements keep the chart's
 * group (and any groups and frame around it), take the old chart's place in
 * the stacking order, and line up with its top-left corner. The old elements
 * are marked deleted, so the swap is one undoable change.
 */
export const replaceChartElements = (
  sceneElements: readonly OrderedExcalidrawElement[],
  groupId: string,
  renderedChart: readonly NonDeletedExcalidrawElement[],
  data: ChartData,
): {
  elements: OrderedExcalidrawElement[];
  chartElements: NonDeletedExcalidrawElement[];
} | null => {
  const oldChart = getChartElements(sceneElements, groupId);
  if (!oldChart.length || !renderedChart.length) {
    return null;
  }
  const [oldX, oldY] = getCommonBounds(oldChart);
  const [newX, newY] = getCommonBounds(renderedChart);
  const outerGroupIds = oldChart[0].groupIds.slice(1);
  const frameId = oldChart[0].frameId;

  const chartElements = tagChartElements(
    renderedChart.map((element) => ({
      ...element,
      x: element.x + oldX - newX,
      y: element.y + oldY - newY,
      groupIds: [...element.groupIds, ...outerGroupIds],
      frameId,
    })),
    data,
    groupId,
  );

  const oldIds = new Set(oldChart.map((element) => element.id));
  const lastOldIndex = sceneElements.reduce(
    (last, element, index) => (oldIds.has(element.id) ? index : last),
    -1,
  );
  const nextElements: ExcalidrawElement[] = [];
  sceneElements.forEach((element, index) => {
    nextElements.push(
      oldIds.has(element.id)
        ? newElementWith(element, { isDeleted: true })
        : element,
    );
    if (index === lastOldIndex) {
      nextElements.push(...chartElements);
    }
  });

  return {
    // the new elements have no order yet; the scene validates it (in dev)
    // before filling gaps itself
    elements: syncInvalidIndices(nextElements),
    chartElements,
  };
};
