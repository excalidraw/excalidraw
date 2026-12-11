import { FONT_FAMILY, FONT_SIZES, getLineHeight } from "@excalidraw/common";

import { newElement, newTextElement } from "@excalidraw/element";

import type { RenderEnvironment } from "@excalidraw/element";

import type { Radians } from "@excalidraw/math";

import { BAR_GAP, BAR_HEIGHT, commonProps } from "./charts.constants";
import {
  createSeriesLegend,
  getBackgroundColor,
  getColorOffset,
  getSeriesColors,
  isSpreadsheetValidForChartType,
} from "./charts.helpers";

import type { ChartElements, Spreadsheet } from "./charts.types";

const FULL_TURN = Math.PI * 2;
/** where the first slice starts: 12 o'clock, running clockwise */
const PIE_START = (-Math.PI / 2) as Radians;
/** slices smaller than this share of the whole get no percentage label */
export const PIE_MIN_LABELLED_SHARE = 0.05;
/** the donut's hole, as a share of its radius */
export const DONUT_HOLE_RATIO = 0.55;

export type PieSlice = {
  label: string;
  value: number;
  share: number;
  start: Radians;
  sweep: Radians;
};

/**
 * The slices of a pie for a one-series table: each row's share of the total,
 * clockwise from 12 o'clock. Empty rows get no slice.
 */
export const getPieSlices = (spreadsheet: Spreadsheet): PieSlice[] => {
  const { values } = spreadsheet.series[0];
  const labels =
    spreadsheet.labels ?? values.map((_, index) => `Value ${index + 1}`);
  const total = values.reduce((sum, value) => sum + value, 0);
  let start = PIE_START as number;
  return values.flatMap((value, index) => {
    if (!(value > 0)) {
      return [];
    }
    const share = value / total;
    const slice = {
      label: labels[index],
      value,
      share,
      start: start as Radians,
      sweep: (share * FULL_TURN) as Radians,
    };
    start += slice.sweep;
    return [slice];
  });
};

const formatShare = (share: number) => `${Number((share * 100).toFixed(1))}%`;

export const renderPieChart = (
  spreadsheet: Spreadsheet,
  x: number,
  y: number,
  colorSeed?: number,
  renderEnvironment?: RenderEnvironment,
  donut = false,
): ChartElements | null => {
  if (!isSpreadsheetValidForChartType(spreadsheet, donut ? "donut" : "pie")) {
    return null;
  }

  const slices = getPieSlices(spreadsheet);
  const colorOffset = getColorOffset(colorSeed);
  const backgroundColor = getBackgroundColor(colorOffset);
  const sliceColors = getSeriesColors(slices.length, colorOffset);
  const radius = BAR_HEIGHT / 2;
  const centerX = x + radius;
  const centerY = y - radius;
  const holeRadius = radius * DONUT_HOLE_RATIO;

  const title = spreadsheet.title
    ? newTextElement({
        backgroundColor,
        ...commonProps,
        text: spreadsheet.title,
        x: centerX,
        y: centerY - radius - BAR_GAP * 2,
        fontFamily: FONT_FAMILY["Lilita One"],
        fontSize: FONT_SIZES.xl,
        lineHeight: getLineHeight(FONT_FAMILY["Lilita One"]),
        textAlign: "center",
        verticalAlign: "bottom",
        renderEnvironment,
      })
    : null;
  const titleElement = title && {
    ...title,
    x: centerX - title.width / 2,
    y: centerY - radius - BAR_GAP * 2 - title.height,
  };

  const wedges = slices.map((slice, index) =>
    newElement({
      ...commonProps,
      type: "ellipse",
      backgroundColor: sliceColors[index],
      fillStyle: "solid",
      x: centerX - radius,
      y: centerY - radius,
      width: radius * 2,
      height: radius * 2,
      // a single slice is the whole pie
      arc:
        slices.length > 1 ? { start: slice.start, sweep: slice.sweep } : null,
    }),
  );

  const hole = donut
    ? [
        newElement({
          ...commonProps,
          type: "ellipse",
          backgroundColor: "#ffffff",
          fillStyle: "solid",
          x: centerX - holeRadius,
          y: centerY - holeRadius,
          width: holeRadius * 2,
          height: holeRadius * 2,
        }),
      ]
    : [];

  // percentages in the middle of each slice (of the ring, for a donut)
  const labelRadius = donut ? (radius + holeRadius) / 2 : radius * 0.62;
  const shareLabels = slices
    .filter((slice) => slice.share >= PIE_MIN_LABELLED_SHARE)
    .map((slice) => {
      const angle = slice.start + slice.sweep / 2;
      const label = newTextElement({
        ...commonProps,
        text: formatShare(slice.share),
        x: 0,
        y: 0,
        fontSize: FONT_SIZES.sm,
        textAlign: "center",
        verticalAlign: "middle",
        renderEnvironment,
      });
      return {
        ...label,
        x: centerX + Math.cos(angle) * labelRadius - label.width / 2,
        y: centerY + Math.sin(angle) * labelRadius - label.height / 2,
      };
    });

  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const totalLabel = donut
    ? (() => {
        const label = newTextElement({
          ...commonProps,
          text: Number(total.toFixed(2)).toLocaleString(),
          x: 0,
          y: 0,
          fontFamily: FONT_FAMILY["Lilita One"],
          fontSize: FONT_SIZES.lg,
          lineHeight: getLineHeight(FONT_FAMILY["Lilita One"]),
          textAlign: "center",
          verticalAlign: "middle",
          renderEnvironment,
        });
        return [
          {
            ...label,
            x: centerX - label.width / 2,
            y: centerY - label.height / 2,
          },
        ];
      })()
    : [];

  const legend = createSeriesLegend(
    slices.map((slice) => ({ title: slice.label, values: [slice.value] })),
    sliceColors,
    centerX,
    centerY + radius + BAR_GAP * 2,
    centerY + radius + BAR_GAP * 2,
    backgroundColor,
    renderEnvironment,
  );

  return [
    ...(titleElement ? [titleElement] : []),
    ...wedges,
    ...hole,
    ...shareLabels,
    ...totalLabel,
    ...legend,
  ];
};
