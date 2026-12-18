import { isDevEnv } from "@excalidraw/common";

import { newElement } from "@excalidraw/element";

import type { RenderEnvironment } from "@excalidraw/element";

import { commonProps } from "./charts.constants";
import {
  chartBaseElements,
  chartXLabels,
  createSeriesLegend,
  getBackgroundColor,
  getCartesianChartLayout,
  getChartDimensions,
  getColorOffset,
  getRotatedTextElementBottom,
  getSeriesColors,
  getZeroLineOffset,
} from "./charts.helpers";

import type { ChartElements, Spreadsheet } from "./charts.types";

export const renderBarChart = (
  spreadsheet: Spreadsheet,
  x: number,
  y: number,
  colorSeed?: number,
  renderEnvironment?: RenderEnvironment,
): ChartElements => {
  const series = spreadsheet.series;
  const layout = getCartesianChartLayout("bar", series.length);
  const allValues = series.flatMap((seriesData) => seriesData.values);
  // Negative values extend the axis below zero instead of being clamped to 0.
  const min = Math.min(0, ...allValues);
  // All-negative data tops out at 0; otherwise keep the minimum scale of 1.
  const max = min < 0 ? Math.max(0, ...allValues) : Math.max(1, ...allValues);
  const range = max - min;
  const zeroOffset = getZeroLineOffset(min, max, layout.chartHeight);
  const colorOffset = getColorOffset(colorSeed);
  const backgroundColor = getBackgroundColor(colorOffset);
  const seriesColors = getSeriesColors(series.length, colorOffset);
  const interBarGap =
    series.length > 1
      ? Math.max(1, Math.floor(layout.gap / (series.length + 1)))
      : 0;
  const barWidth =
    series.length > 1
      ? Math.max(
          2,
          (layout.slotWidth - interBarGap * (series.length - 1)) /
            series.length,
        )
      : layout.slotWidth;
  const clusterWidth =
    series.length * barWidth + interBarGap * (series.length - 1);
  const clusterOffset = (layout.slotWidth - clusterWidth) / 2;

  const bars = series[0].values.flatMap((_, categoryIndex) =>
    series.map((seriesData, seriesIndex) => {
      const value = seriesData.values[categoryIndex] ?? 0;
      const barHeight = (Math.abs(value) / range) * layout.chartHeight;
      const zeroY = y - layout.gap - zeroOffset;
      const barColor =
        series.length > 1 ? seriesColors[seriesIndex] : backgroundColor;
      return newElement({
        backgroundColor: barColor,
        ...commonProps,
        type: "rectangle",
        fillStyle: series.length > 1 ? "solid" : commonProps.fillStyle,
        strokeColor: series.length > 1 ? barColor : commonProps.strokeColor,
        x:
          x +
          categoryIndex * (layout.slotWidth + layout.gap) +
          layout.gap +
          clusterOffset +
          seriesIndex * (barWidth + interBarGap),
        // positive bars grow up from the zero line, negative ones hang down
        y: value >= 0 ? zeroY - barHeight : zeroY,
        width: barWidth,
        height: barHeight,
      });
    }),
  );

  const baseElements = chartBaseElements(
    spreadsheet,
    x,
    y,
    backgroundColor,
    layout,
    max,
    isDevEnv(),
    renderEnvironment,
    min,
  );
  const xLabels = chartXLabels(
    spreadsheet,
    x,
    y,
    backgroundColor,
    layout,
    renderEnvironment,
  );
  const xLabelsBottomY = Math.max(
    y + layout.gap / 2,
    ...xLabels.map((label) => getRotatedTextElementBottom(label)),
  );
  const { chartWidth } = getChartDimensions(spreadsheet, layout);
  const seriesLegend = createSeriesLegend(
    series,
    seriesColors,
    x + chartWidth / 2,
    xLabelsBottomY,
    y + layout.gap * 5,
    backgroundColor,
    renderEnvironment,
  );

  return [...baseElements, ...bars, ...seriesLegend];
};
