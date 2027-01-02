import React, { useEffect, useState } from "react";

import { resolvablePromise } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { render, waitFor } from "./test-utils";

import type { ExcalidrawImperativeAPI } from "../types";

const { h } = window;

describe("scene initialization", () => {
  it("keeps elements set via updateScene() right after receiving the API", async () => {
    const rect = API.createElement({
      type: "rectangle",
      id: "A",
      index: "a0" as any,
    });

    const Wrapper = () => {
      const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);

      useEffect(() => {
        api?.updateScene({ elements: [rect] });
      }, [api]);

      return <Excalidraw onExcalidrawAPI={setApi} />;
    };

    await render(<Wrapper />);

    await waitFor(() => {
      expect(
        h.app.scene.getNonDeletedElements().map((element) => element.id),
      ).toEqual(["A"]);
    });
  });

  it("keeps elements set via updateScene() right after receiving the API when remounted in StrictMode", async () => {
    const rect = API.createElement({
      type: "rectangle",
      id: "A",
      index: "a0" as any,
    });

    const Wrapper = () => {
      const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);

      useEffect(() => {
        api?.updateScene({ elements: [rect] });
      }, [api]);

      return <Excalidraw onExcalidrawAPI={setApi} />;
    };

    await render(
      <React.StrictMode>
        <Wrapper />
      </React.StrictMode>,
    );

    await waitFor(() => {
      expect(
        h.app.scene.getNonDeletedElements().map((element) => element.id),
      ).toEqual(["A"]);
    });
  });

  it("applies updateScene() called while async initialData is loading after initialData", async () => {
    const initialRect = API.createElement({
      type: "rectangle",
      id: "initial",
      index: "a0" as any,
    });
    const hostRect = API.createElement({
      type: "rectangle",
      id: "host",
      index: "a1" as any,
    });
    const initialDataPromise = resolvablePromise<any>();

    const renderPromise = render(
      <Excalidraw
        initialData={initialDataPromise}
        onExcalidrawAPI={(api) => {
          api?.updateScene({
            elements: [hostRect],
            appState: { viewBackgroundColor: "#ff0000" },
          });
        }}
      />,
    );

    initialDataPromise.resolve({ elements: [initialRect] });
    await renderPromise;

    await waitFor(() => {
      expect(
        h.app.scene.getNonDeletedElements().map((element) => element.id),
      ).toEqual(["host"]);
      expect(h.state.viewBackgroundColor).toBe("#ff0000");
    });
  });
});
