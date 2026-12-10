import { CaptureUpdateAction } from "@excalidraw/history";

import { getSelectedChart, tryParseSpreadsheet } from "../charts";
import { pencilIcon } from "../components/icons";

import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

/** the editable chart that the selection is part of, with its parsed table */
const getEditableChart = (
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
  const parsed = tryParseSpreadsheet(chart.data.rawText);
  return parsed.ok ? { ...chart, spreadsheet: parsed.data } : null;
};

export const actionEditChart = register({
  name: "editChart",
  label: "labels.editChartData",
  icon: pencilIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  keywords: ["chart", "graph", "data", "table", "values"],
  predicate: (elements, appState, _, app) => !!getEditableChart(appState, app),
  perform(elements, appState, _, app) {
    const chart = getEditableChart(appState, app);
    if (!chart) {
      return false;
    }
    return {
      appState: {
        ...appState,
        openDialog: {
          name: "charts",
          data: chart.spreadsheet,
          rawText: chart.data.rawText,
          editing: {
            groupId: chart.groupId,
            chartType: chart.data.chartType,
            colorSeed: chart.data.colorSeed,
            showValues: chart.data.showValues,
          },
        },
      },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});
