import { CaptureUpdateAction } from "@excalidraw/history";

import {
  addColumnRightIcon,
  addRowBelowIcon,
  removeColumnIcon,
  removeRowIcon,
} from "../components/icons";

import { register } from "./register";

export const actionAddSpreadsheetRowBelow = register({
  name: "addSpreadsheetRowBelow",
  label: "labels.addRowBelow",
  icon: addRowBelowIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLine("add", "row"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.addLineAfterSelected("row") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});

export const actionAddSpreadsheetColumnRight = register({
  name: "addSpreadsheetColumnRight",
  label: "labels.addColumnRight",
  icon: addColumnRightIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLine("add", "column"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.addLineAfterSelected("column") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});

export const actionRemoveSpreadsheetRow = register({
  name: "removeSpreadsheetRow",
  label: "labels.removeRow",
  icon: removeRowIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLine("remove", "row"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.removeSelectedLine("row") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});

export const actionRemoveSpreadsheetColumn = register({
  name: "removeSpreadsheetColumn",
  label: "labels.removeColumn",
  icon: removeColumnIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLine("remove", "column"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.removeSelectedLine("column") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});
