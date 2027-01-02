import type { ChartType } from "@excalidraw/element/types";

import type { RenderEnvironment } from "@excalidraw/element";

import { renderBarChart } from "./charts.bar";
import { renderLineChart } from "./charts.line";
import {
  tryParseCells,
  tryParseNumber,
  tryParseSpreadsheet,
} from "./charts.parse";
import { renderRadarChart } from "./charts.radar";

import type { ChartElements, ChartOptions, Spreadsheet } from "./charts.types";

export {
  type ParseSpreadsheetResult,
  type Spreadsheet,
  type SpreadsheetSeries,
  type ChartElements,
  type ChartOptions,
} from "./charts.types";

export { isSpreadsheetValidForChartType } from "./charts.helpers";
export {
  type ChartData,
  getChartData,
  getSelectedChart,
  replaceChartElements,
  tagChartElements,
} from "./charts.editable";
export { tryParseCells, tryParseNumber, tryParseSpreadsheet };

export const renderSpreadsheet = (
  chartType: ChartType,
  spreadsheet: Spreadsheet,
  x: number,
  y: number,
  colorSeed?: number,
  renderEnvironment?: RenderEnvironment,
  options?: ChartOptions,
): ChartElements | null => {
  if (chartType === "line") {
    return renderLineChart(
      spreadsheet,
      x,
      y,
      colorSeed,
      renderEnvironment,
      options,
    );
  }
  if (chartType === "radar") {
    return renderRadarChart(spreadsheet, x, y, colorSeed, renderEnvironment);
  }
  return renderBarChart(
    spreadsheet,
    x,
    y,
    colorSeed,
    renderEnvironment,
    options,
  );
};
