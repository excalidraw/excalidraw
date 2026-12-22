import { CaptureUpdateAction } from "@excalidraw/history";

import {
  chartTableToTSV,
  getSelectedChart,
  tryParseSpreadsheet,
} from "../charts";
import {
  copyTextToSystemClipboard,
  probablySupportsClipboardWriteText,
} from "../clipboard";
import { copyIcon } from "../components/icons";
import { t } from "../i18n";

import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

/** the table text of the editable chart that the selection is part of */
const getSelectedChartTable = (
  appState: Readonly<Pick<AppState, "selectedElementIds">>,
  app: AppClassProperties,
) => {
  const chart = getSelectedChart(
    app.scene.getSelectedElements({
      selectedElementIds: appState.selectedElementIds,
    }),
  );
  if (!chart) {
    return null;
  }
  return tryParseSpreadsheet(chart.data.rawText).ok ? chart.data.rawText : null;
};

export const actionCopyChartData = register({
  name: "copyChartData",
  label: "labels.copyChartData",
  icon: copyIcon,
  viewMode: true,
  trackEvent: { category: "element" },
  keywords: ["chart", "graph", "data", "table", "csv", "spreadsheet", "copy"],
  predicate: (elements, appState, _, app) =>
    probablySupportsClipboardWriteText &&
    !!getSelectedChartTable(appState, app),
  async perform(elements, appState, _, app) {
    const table = getSelectedChartTable(appState, app);
    if (!table) {
      return false;
    }
    try {
      await copyTextToSystemClipboard(chartTableToTSV(table));
    } catch (error: any) {
      return {
        appState: {
          errorMessage: t("errors.copyToSystemClipboardFailed"),
        },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    }
    return {
      appState: { toast: { message: t("toast.copyChartData") } },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});
