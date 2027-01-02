import React, { useLayoutEffect, useMemo, useRef, useState } from "react";

import { newTextElement } from "@excalidraw/element";

import type {
  ChartType,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { trackEvent } from "../analytics";
import {
  isSpreadsheetValidForChartType,
  renderSpreadsheet,
  tryParseTable,
} from "../charts";
import { t } from "../i18n";
import { exportScene } from "../scene/export";

import { useUIAppState } from "../context/ui-appState";

import { useApp } from "./App.context";
import { Dialog } from "./Dialog";

import "./PasteChartDialog.scss";

import { bucketFillIcon } from "./icons";

import type { ChartElements, Spreadsheet } from "../charts";

type OnInsertChart = (chartType: ChartType, elements: ChartElements) => void;

const getChartTypeLabel = (chartType: ChartType) => {
  switch (chartType) {
    case "bar":
      return t("labels.chartType_bar");
    case "line":
      return t("labels.chartType_line");
    case "radar":
      return t("labels.chartType_radar");
    default:
      return chartType;
  }
};

const ChartPreviewBtn = (props: {
  spreadsheet: Spreadsheet | null;
  chartType: ChartType;
  colorSeed: number;
  onClick: OnInsertChart;
}) => {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [chartElements, setChartElements] = useState<ChartElements | null>(
    null,
  );
  const { theme } = useUIAppState();
  const { renderEnvironment } = useApp();

  useLayoutEffect(() => {
    if (!props.spreadsheet) {
      setChartElements(null);
      return;
    }

    const elements = renderSpreadsheet(
      props.chartType,
      props.spreadsheet,
      0,
      0,
      props.colorSeed,
      renderEnvironment,
    );
    if (!elements) {
      setChartElements(null);
      previewRef.current?.replaceChildren();
      return;
    }
    setChartElements(elements);
    let svg: SVGSVGElement;
    const previewNode = previewRef.current!;

    (async () => {
      svg = await exportScene({
        type: "svg",
        data: {
          elements,
          files: null,
        },
        config: {
          skipInliningFonts: true,
          theme,
          canvasBackgroundColor: false,
          environment: renderEnvironment,
        },
      });
      svg.querySelector(".style-fonts")?.remove();
      previewNode.replaceChildren();
      previewNode.appendChild(svg);
    })();

    return () => {
      previewNode.replaceChildren();
    };
  }, [
    props.spreadsheet,
    props.chartType,
    props.colorSeed,
    theme,
    renderEnvironment,
  ]);

  const chartTypeLabel = getChartTypeLabel(props.chartType);

  return (
    <button
      type="button"
      className="ChartPreview"
      aria-label={chartTypeLabel}
      onClick={() => {
        if (chartElements) {
          props.onClick(props.chartType, chartElements);
        }
      }}
    >
      <div className="ChartPreview__canvas" ref={previewRef} />
      <div className="ChartPreview__label">{chartTypeLabel}</div>
    </button>
  );
};

const ElementsPreviewBtn = ({
  elements,
  label,
  onClick,
}: {
  elements: readonly NonDeletedExcalidrawElement[];
  label: string;
  onClick: () => void;
}) => {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const { theme } = useUIAppState();
  const { renderEnvironment } = useApp();

  useLayoutEffect(() => {
    const previewNode = previewRef.current!;

    (async () => {
      const svg = await exportScene({
        type: "svg",
        data: {
          elements,
          files: null,
        },
        config: {
          skipInliningFonts: true,
          theme,
          canvasBackgroundColor: false,
          environment: renderEnvironment,
        },
      });
      svg.querySelector(".style-fonts")?.remove();
      previewNode.replaceChildren();
      previewNode.appendChild(svg);
    })();

    return () => {
      previewNode.replaceChildren();
    };
  }, [elements, theme, renderEnvironment]);

  return (
    <button
      type="button"
      className="ChartPreview"
      aria-label={label}
      onClick={onClick}
    >
      <div className="ChartPreview__canvas" ref={previewRef} />
      <div className="ChartPreview__label">{label}</div>
    </button>
  );
};

export const PasteChartDialog = ({
  data,
  rawText,
  onClose,
}: {
  data: Spreadsheet;
  rawText: string;
  onClose: () => void;
}) => {
  const { onInsertElements, focusContainer, renderEnvironment, spreadsheet } =
    useApp();
  const [colorSeed, setColorSeed] = useState(Math.random());

  const createTextElements = React.useCallback(
    () => [
      newTextElement({ text: rawText.trim(), x: 0, y: 0, renderEnvironment }),
    ],
    [rawText, renderEnvironment],
  );
  // For the previews only, which are drawn anew for other elements. What's
  // inserted is created once it's picked: the fonts to measure it by may not
  // have been in yet when the dialog opened.
  const textPreview = useMemo(createTextElements, [createTextElements]);
  const table = useMemo(() => {
    const rows = tryParseTable(rawText);
    return rows && { rows, preview: spreadsheet.createTable(rows).elements };
  }, [rawText, spreadsheet]);

  const handleReshuffleColors = React.useCallback(() => {
    setColorSeed(Math.random());
  }, []);

  const handleClose = React.useCallback(() => {
    if (onClose) {
      onClose();
    }
  }, [onClose]);

  const handleChartClick = (chartType: ChartType, elements: ChartElements) => {
    onInsertElements(elements);
    trackEvent("paste", "chart", chartType);
    onClose();
    focusContainer();
  };

  const handlePlainTextClick = () => {
    onInsertElements(createTextElements());
    trackEvent("paste", "chart", "plaintext");
    onClose();
    focusContainer();
  };

  const handleSpreadsheetClick = (rows: string[][]) => {
    spreadsheet.insertTable(rows);
    trackEvent("paste", "chart", "spreadsheet");
    onClose();
    focusContainer();
  };

  return (
    <Dialog
      size="regular"
      onCloseRequest={handleClose}
      title={
        <div className="PasteChartDialog__title">
          <div className="PasteChartDialog__titleText">
            {t("labels.pasteCharts")}
          </div>
          <div
            className="PasteChartDialog__reshuffleBtn"
            onClick={handleReshuffleColors}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                handleReshuffleColors();
              }
            }}
          >
            {bucketFillIcon}
          </div>
        </div>
      }
      className={"PasteChartDialog"}
      autofocus={false}
    >
      <div className={"container"}>
        {(["bar", "line", "radar"] as const).map((chartType) => {
          if (!isSpreadsheetValidForChartType(data, chartType)) {
            return null;
          }

          return (
            <ChartPreviewBtn
              key={chartType}
              chartType={chartType}
              spreadsheet={data}
              colorSeed={colorSeed}
              onClick={handleChartClick}
            />
          );
        })}
        {table && (
          <ElementsPreviewBtn
            elements={table.preview}
            label={t("element.spreadsheet")}
            onClick={() => handleSpreadsheetClick(table.rows)}
          />
        )}
        {rawText && (
          <ElementsPreviewBtn
            elements={textPreview}
            label={t("labels.chartType_plaintext")}
            onClick={handlePlainTextClick}
          />
        )}
      </div>
    </Dialog>
  );
};
