import React from "react";
import { vi } from "vitest";

import { arrayToMap, resolvablePromise } from "@excalidraw/common";
import { LinearElementEditor } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import {
  ActionControl,
  ActionControlsProvider,
  Excalidraw,
  useCommand,
  useCommands,
  useEditorState,
  useHistory,
  useProperty,
  useSelection,
} from "../index";

import { actionZoomIn } from "../actions";

import { API } from "./helpers/api";
import { act, fireEvent, render, screen, unmountComponent } from "./test-utils";

import type { PanelComponentProps } from "../actions/types";
import type { ExcalidrawImperativeAPI } from "../types";

unmountComponent();

const { h } = window;

/** a minimal host UI built only on the public headless API */
const HostPanel = () => {
  const theme = useEditorState((state) => state.theme);
  const { selectedElements } = useSelection();
  const activeToolType = useEditorState((state) => state.activeTool.type);
  const group = useCommand("group");
  const strokeColor = useProperty("strokeColor");
  const { canUndo } = useHistory();
  const commands = useCommands();

  return (
    <div data-testid="host-panel">
      <span data-testid="theme">{theme}</span>
      <span data-testid="selected">{selectedElements.length}</span>
      <span data-testid="tool">{activeToolType}</span>
      <span data-testid="group-enabled">{String(group.enabled)}</span>
      <span data-testid="group-label">{group.label}</span>
      <span data-testid="stroke">{String(strokeColor.value)}</span>
      <span data-testid="can-undo">{String(canUndo)}</span>
      <span data-testid="meta">
        {commands.getMeta("selectAll")?.viewMode === false ? "no-view" : ""}
      </span>
      <button data-testid="group" onClick={() => group.execute()} />
      <button data-testid="red" onClick={() => strokeColor.set("#e03131")} />
    </div>
  );
};

const text = (testId: string) => screen.getByTestId(testId).textContent;

const renderHostPanel = async () => {
  const apiPromise = resolvablePromise<ExcalidrawImperativeAPI>();
  await render(
    <Excalidraw onExcalidrawAPI={(api) => apiPromise.resolve(api as any)}>
      <HostPanel />
    </Excalidraw>,
  );
  return apiPromise;
};

const selectTwoRectangles = () => {
  const rect1 = API.createElement({ type: "rectangle", x: 0, y: 0 });
  const rect2 = API.createElement({ type: "rectangle", x: 100, y: 0 });
  act(() => {
    API.setElements([rect1, rect2]);
    API.setSelectedElements([rect1, rect2]);
  });
};

describe("public headless API", () => {
  it("reads editor state, selection and tools", async () => {
    const excalidrawAPI = await renderHostPanel();

    expect(text("theme")).toBe("light");
    expect(text("selected")).toBe("0");
    expect(text("tool")).toBe("selection");
    expect(text("meta")).toBe("no-view");

    selectTwoRectangles();
    expect(text("selected")).toBe("2");

    // changes go through excalidrawAPI, the hooks re-render with them
    act(() => {
      excalidrawAPI.setActiveTool({ type: "rectangle" });
    });
    expect(h.state.activeTool.type).toBe("rectangle");
    expect(text("tool")).toBe("rectangle");
  });

  it("runs commands", async () => {
    await renderHostPanel();

    expect(text("group-enabled")).toBe("false");
    expect(text("group-label")).toBe("Group selection");

    selectTwoRectangles();
    expect(text("group-enabled")).toBe("true");

    fireEvent.click(screen.getByTestId("group"));
    expect(h.elements.every((element) => element.groupIds.length === 1)).toBe(
      true,
    );
    expect(text("can-undo")).toBe("true");
  });

  it("enables deleting only with a selection", async () => {
    const DeleteButton = () => {
      const command = useCommand("deleteSelectedElements");
      return (
        <span data-testid="delete-enabled">{String(command.enabled)}</span>
      );
    };

    await render(
      <Excalidraw>
        <DeleteButton />
      </Excalidraw>,
    );
    expect(text("delete-enabled")).toBe("false");

    selectTwoRectangles();
    expect(text("delete-enabled")).toBe("true");

    act(() => {
      API.setSelectedElements([]);
    });
    expect(text("delete-enabled")).toBe("false");

    // editing a line's points deletes points, whatever the selection
    const line = API.createElement({ type: "line" });
    act(() => {
      API.setElements([line]);
      API.setAppState({
        selectedLinearElement: {
          ...new LinearElementEditor(line, arrayToMap([line])),
          isEditing: true,
        },
      });
    });
    expect(text("delete-enabled")).toBe("true");
  });

  it("reads and sets style properties", async () => {
    await renderHostPanel();
    selectTwoRectangles();

    expect(text("stroke")).toBe("#1e1e1e");

    fireEvent.click(screen.getByTestId("red"));
    expect(
      h.elements.every((element) => element.strokeColor === "#e03131"),
    ).toBe(true);
    expect(text("stroke")).toBe("#e03131");
  });

  it("works with host-registered actions", async () => {
    const perform = vi.fn(() => ({
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    }));

    const HostCommand = () => {
      const command = useCommand("host:sayHello");
      return (
        <button data-testid="host-command" onClick={() => command.execute()}>
          {command.available ? command.label : "unavailable"}
        </button>
      );
    };

    const apiPromise = resolvablePromise<ExcalidrawImperativeAPI>();
    await render(
      <Excalidraw onExcalidrawAPI={(api) => apiPromise.resolve(api as any)}>
        <HostCommand />
      </Excalidraw>,
    );
    const excalidrawAPI = await apiPromise;

    expect(text("host-command")).toBe("unavailable");

    act(() => {
      excalidrawAPI.registerAction({
        name: "host:sayHello",
        label: "Say hello",
        trackEvent: false,
        perform,
      });
    });
    expect(text("host-command")).toBe("Say hello");

    fireEvent.click(screen.getByTestId("host-command"));
    expect(perform).toHaveBeenCalledTimes(1);
  });
});

describe("<ActionControl>", () => {
  it("renders the control a host sets, in the default UI too", async () => {
    // module-level in a real host: a new object re-renders every control
    const controls = {
      undo: () => <button data-testid="host-undo" />,
    };

    await render(
      <ActionControlsProvider controls={controls}>
        <Excalidraw>
          <div data-testid="host-slot">
            <ActionControl name="undo" />
            <ActionControl name="redo" />
          </div>
        </Excalidraw>
      </ActionControlsProvider>,
    );

    // the default footer and the host's own slot both use the override
    expect(screen.getAllByTestId("host-undo")).toHaveLength(2);
    expect(screen.queryByTestId("button-undo")).toBeNull();
    // actions it doesn't list keep their default control
    expect(screen.getAllByTestId("button-redo").length).toBeGreaterThan(0);
  });

  it("renders a host action's PanelComponent once registered", async () => {
    const perform = vi.fn(() => ({
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    }));

    const PanelComponent = ({
      data,
      updateData,
      renderAction,
    }: PanelComponentProps) => (
      <div>
        <button data-testid="host-panel-button" onClick={() => updateData(1)}>
          {data?.greeting}
        </button>
        {renderAction("redo")}
      </div>
    );

    const apiPromise = resolvablePromise<ExcalidrawImperativeAPI>();
    await render(
      <Excalidraw onExcalidrawAPI={(api) => apiPromise.resolve(api as any)}>
        <div data-testid="host-slot">
          <ActionControl name="host:panel" data={{ greeting: "hello" }} />
        </div>
      </Excalidraw>,
    );
    const excalidrawAPI = await apiPromise;

    expect(screen.getByTestId("host-slot").childElementCount).toBe(0);

    act(() => {
      excalidrawAPI.registerAction({
        name: "host:panel",
        label: "Host panel",
        trackEvent: false,
        perform,
        PanelComponent,
      });
    });

    expect(text("host-panel-button")).toBe("hello");
    // renderAction renders other actions' controls
    expect(
      screen
        .getByTestId("host-slot")
        .querySelector("[data-testid='button-redo']"),
    ).not.toBeNull();

    fireEvent.click(screen.getByTestId("host-panel-button"));
    expect(perform).toHaveBeenCalledTimes(1);
    expect(perform.mock.calls[0]).toContain(1);
  });

  describe("host action reusing a built-in name", () => {
    const HostZoomIn = () => <button data-testid="host-zoom-in" />;

    const renderWithHostZoomIn = async (
      wrap: (children: React.ReactNode) => React.ReactNode = (children) =>
        children,
    ) => {
      const apiPromise = resolvablePromise<ExcalidrawImperativeAPI>();
      await render(
        <>
          {wrap(
            <Excalidraw
              onExcalidrawAPI={(api) => apiPromise.resolve(api as any)}
            >
              <div data-testid="host-slot">
                <ActionControl name="zoomIn" />
              </div>
            </Excalidraw>,
          )}
        </>,
      );
      const excalidrawAPI = await apiPromise;
      act(() => {
        excalidrawAPI.registerAction({
          ...actionZoomIn,
          PanelComponent: HostZoomIn,
        });
      });
    };

    const hostSlot = () => screen.getByTestId("host-slot");

    it("renders the default control for the built-in action", async () => {
      await render(
        <Excalidraw>
          <div data-testid="host-slot">
            <ActionControl name="zoomIn" />
          </div>
        </Excalidraw>,
      );

      expect(hostSlot().querySelector(".zoom-in-button")).not.toBeNull();
    });

    it("renders the host action's PanelComponent without a provider", async () => {
      await renderWithHostZoomIn();

      expect(
        hostSlot().querySelector("[data-testid='host-zoom-in']"),
      ).not.toBeNull();
      expect(hostSlot().querySelector(".zoom-in-button")).toBeNull();
    });

    it("renders the control a provider sets over the PanelComponent", async () => {
      const controls = {
        zoomIn: () => <button data-testid="provider-zoom-in" />,
      };

      await renderWithHostZoomIn((children) => (
        <ActionControlsProvider controls={controls}>
          {children}
        </ActionControlsProvider>
      ));

      expect(
        hostSlot().querySelector("[data-testid='provider-zoom-in']"),
      ).not.toBeNull();
      expect(screen.queryByTestId("host-zoom-in")).toBeNull();
      expect(hostSlot().querySelector(".zoom-in-button")).toBeNull();
    });
  });

  it("renders nothing for actions the host turned off", async () => {
    await render(
      <Excalidraw
        UIOptions={{ canvasActions: { changeViewBackgroundColor: false } }}
      >
        <div data-testid="host-slot">
          <ActionControl name="changeViewBackgroundColor" />
        </div>
      </Excalidraw>,
    );

    expect(screen.getByTestId("host-slot").childElementCount).toBe(0);
  });
});
