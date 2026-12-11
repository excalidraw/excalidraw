import React, { useLayoutEffect, useMemo, useRef, useState } from "react";

import { newTextElement } from "@excalidraw/element";

import type { ChartType } from "@excalidraw/element/types";

import { trackEvent } from "../analytics";
import {
  isSpreadsheetValidForChartType,
  renderSpreadsheet,
  tagChartElements,
  tryParseSpreadsheet,
} from "../charts";
import { t } from "../i18n";
import { exportScene } from "../scene/export";

import { useUIAppState } from "../context/ui-appState";

import { useApp } from "./App.context";
import { CheckboxItem } from "./CheckboxItem";
import { Dialog } from "./Dialog";

import "./PasteChartDialog.scss";

import { bucketFillIcon } from "./icons";

import type { ChartElements, Spreadsheet } from "../charts";

type OnPlainTextPaste = (rawText: string) => void;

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
  /** the type of the chart being edited */
  isCurrent?: boolean;
  showValues?: boolean;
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
      { showValues: props.showValues },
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
    props.showValues,
    theme,
    renderEnvironment,
  ]);

  const chartTypeLabel = getChartTypeLabel(props.chartType);

  return (
    <button
      type="button"
      className={`ChartPreview${
        props.isCurrent ? " ChartPreview--current" : ""
      }`}
      aria-label={chartTypeLabel}
      aria-pressed={props.isCurrent}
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

const PlainTextPreviewBtn = (props: {
  rawText: string;
  onClick: OnPlainTextPaste;
}) => {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const { theme } = useUIAppState();
  const { renderEnvironment } = useApp();

  useLayoutEffect(() => {
    if (!props.rawText) {
      return;
    }

    const textElement = newTextElement({
      text: props.rawText,
      x: 0,
      y: 0,
    });

    const previewNode = previewRef.current!;

    (async () => {
      const svg = await exportScene({
        type: "svg",
        data: {
          elements: [textElement],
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
  }, [props.rawText, theme, renderEnvironment]);

  return (
    <button
      type="button"
      className="ChartPreview"
      aria-label={t("labels.chartType_plaintext")}
      onClick={() => {
        props.onClick(props.rawText);
      }}
    >
      <div className="ChartPreview__canvas" ref={previewRef} />
      <div className="ChartPreview__label">
        {t("labels.chartType_plaintext")}
      </div>
    </button>
  );
};

export const PasteChartDialog = ({
  data,
  rawText,
  editing,
  onClose,
}: {
  data: Spreadsheet;
  rawText: string;
  /** an existing chart to redraw, instead of inserting a new one */
  editing?: {
    groupId: string;
    chartType: ChartType;
    colorSeed: number;
    showValues?: boolean;
  };
  onClose: () => void;
}) => {
  const { onInsertElements, replaceChart, focusContainer, renderEnvironment } =
    useApp();
  const [colorSeed, setColorSeed] = useState(
    () => editing?.colorSeed ?? Math.random(),
  );
  const [showValues, setShowValues] = useState(!!editing?.showValues);
  // the table being edited, and the last version of it that could be charted
  const [text, setText] = useState(rawText);
  const [chartable, setChartable] = useState({ text: rawText, data });
  const parsed = useMemo(
    () => (editing ? tryParseSpreadsheet(text) : null),
    [editing, text],
  );
  if (parsed?.ok && chartable.text !== text) {
    setChartable({ text, data: parsed.data });
  }
  const spreadsheet = editing ? chartable.data : data;

  const handleReshuffleColors = React.useCallback(() => {
    setColorSeed(Math.random());
  }, []);

  const handleClose = React.useCallback(() => {
    if (onClose) {
      onClose();
    }
  }, [onClose]);

  const handleChartClick = (chartType: ChartType, elements: ChartElements) => {
    const chartData = {
      rawText: editing ? chartable.text : rawText,
      chartType,
      colorSeed,
      ...(showValues && { showValues }),
    };
    if (editing) {
      replaceChart(editing.groupId, elements, chartData);
      trackEvent("element", "editChart", chartType);
    } else {
      onInsertElements(tagChartElements(elements, chartData));
      trackEvent("paste", "chart", chartType);
    }
    onClose();
    focusContainer();
  };

  const handlePlainTextClick = (rawText: string) => {
    const textElement = newTextElement({
      text: rawText,
      x: 0,
      y: 0,
      renderEnvironment,
    });
    onInsertElements([textElement]);
    trackEvent("paste", "chart", "plaintext");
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
            {editing ? t("labels.editChart") : t("labels.pasteCharts")}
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
      {editing && (
        <div className="PasteChartDialog__data">
          <textarea
            className="PasteChartDialog__dataInput"
            aria-label={t("labels.chartData")}
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            rows={Math.min(10, Math.max(4, text.split("\n").length + 1))}
          />
          <div
            className={`PasteChartDialog__dataHint${
              parsed && !parsed.ok ? " PasteChartDialog__dataHint--error" : ""
            }`}
          >
            {parsed && !parsed.ok
              ? t("labels.chartDataInvalid")
              : t("labels.chartDataHint")}
          </div>
        </div>
      )}
      <CheckboxItem
        className="PasteChartDialog__showValues"
        checked={showValues}
        onChange={setShowValues}
      >
        {t("labels.chartShowValues")}
      </CheckboxItem>
      <div className={"container"}>
        {(["bar", "line", "radar"] as const).map((chartType) => {
          if (!isSpreadsheetValidForChartType(spreadsheet, chartType)) {
            return null;
          }

          return (
            <ChartPreviewBtn
              key={chartType}
              chartType={chartType}
              spreadsheet={spreadsheet}
              colorSeed={colorSeed}
              onClick={handleChartClick}
              isCurrent={editing?.chartType === chartType}
              showValues={showValues}
            />
          );
        })}
        {rawText && !editing && (
          <PlainTextPreviewBtn
            rawText={rawText}
            onClick={handlePlainTextClick}
          />
        )}
      </div>
    </Dialog>
  );
};
