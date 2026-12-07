import { StrictMode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { APP_ROUTES } from "../app_routes";
import ExcalidrawApp from "../App";

const mocks = vi.hoisted(() => ({
  exportBridge: vi.fn(() => null),
  locationReplace: vi.fn(),
}));

vi.mock("../ExcalidrawPlusIframeExport", () => ({
  ExcalidrawPlusIframeExport: mocks.exportBridge,
}));

vi.mock("../data/firebase.ts", () => ({
  isSavedToFirebase: () => true,
  loadFilesFromFirebase: async () => ({
    loadedFiles: [],
    erroredFiles: [],
  }),
  loadFromFirebase: async () => null,
  saveFilesToFirebase: async () => ({
    savedFiles: new Map(),
    erroredFiles: new Map(),
  }),
  saveToFirebase: () => {},
  uploadBytesToFirebase: () => {},
}));

const originalWindow = window;

const stubWindow = (isTopLevel: boolean) => {
  const mockLocation = {
    pathname: APP_ROUTES.excalidrawPlusExport,
    replace: mocks.locationReplace,
  };

  const mockWindow = new Proxy(originalWindow, {
    get(target, property) {
      if (property === "location") {
        return mockLocation;
      }
      if (property === "self") {
        return mockWindow;
      }
      if (property === "top") {
        return isTopLevel ? mockWindow : target;
      }

      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  vi.stubGlobal("window", mockWindow);
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mocks.exportBridge.mockClear();
  mocks.locationReplace.mockClear();
});

it("redirects a top-level Plus export visit to the 404 page once in StrictMode", () => {
  stubWindow(true);

  render(
    <StrictMode>
      <ExcalidrawApp />
    </StrictMode>,
  );

  expect(mocks.locationReplace).toHaveBeenCalledTimes(1);
  expect(mocks.locationReplace).toHaveBeenCalledWith("/404");
  expect(mocks.exportBridge).not.toHaveBeenCalled();
});

it("keeps rendering the Plus export bridge inside an iframe", () => {
  stubWindow(false);

  render(
    <StrictMode>
      <ExcalidrawApp />
    </StrictMode>,
  );

  expect(mocks.exportBridge).toHaveBeenCalled();
  expect(mocks.locationReplace).not.toHaveBeenCalled();
});
