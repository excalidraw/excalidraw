import { isSpreadsheetLines } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import {
  addColumnRightIcon,
  addRowBelowIcon,
  removeColumnIcon,
  removeRowIcon,
} from "../components/icons";

import { register } from "./register";

import type { Action } from "./types";

/** what it's called for the selected row or column, or for several of them */
const getLabel =
  (one: string, several: string): Action["label"] =>
  (elements, appState, app) => {
    const { selectedSpreadsheetCell: selected } = app.state;
    return isSpreadsheetLines(selected) && selected.length > 1 ? several : one;
  };

export const actionAddSpreadsheetRowBelow = register({
  name: "addSpreadsheetRowBelow",
  label: getLabel("labels.addRowBelow", "labels.addRowsBelow"),
  icon: addRowBelowIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLines("add", "row"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.addLinesAfterSelected("row") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});

export const actionAddSpreadsheetColumnRight = register({
  name: "addSpreadsheetColumnRight",
  label: getLabel("labels.addColumnRight", "labels.addColumnsRight"),
  icon: addColumnRightIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLines("add", "column"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.addLinesAfterSelected("column") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});

export const actionRemoveSpreadsheetRow = register({
  name: "removeSpreadsheetRow",
  label: getLabel("labels.removeRow", "labels.removeRows"),
  icon: removeRowIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLines("remove", "row"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.removeSelectedLines("row") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});

export const actionRemoveSpreadsheetColumn = register({
  name: "removeSpreadsheetColumn",
  label: getLabel("labels.removeColumn", "labels.removeColumns"),
  icon: removeColumnIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    app.spreadsheet.canChangeSelectedLines("remove", "column"),
  perform(elements, appState, _, app) {
    return (
      app.spreadsheet.removeSelectedLines("column") && {
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }
    );
  },
});
