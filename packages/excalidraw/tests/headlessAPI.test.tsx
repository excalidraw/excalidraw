import React from "react";

import {
  Excalidraw,
  useCommand,
  useCommands,
  useEditorState,
  useHistory,
  useProperty,
  useSelection,
  useTool,
} from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, screen, unmountComponent } from "./test-utils";

unmountComponent();

const { h } = window;

/** a minimal host UI built only on the public headless API */
const HostPanel = () => {
  const theme = useEditorState((state) => state.theme);
  const { selectedElements } = useSelection();
  const { activeTool, setActiveTool } = useTool();
  const group = useCommand("group");
  const strokeColor = useProperty("strokeColor");
  const { canUndo } = useHistory();
  const commands = useCommands();

  return (
    <div data-testid="host-panel">
      <span data-testid="theme">{theme}</span>
      <span data-testid="selected">{selectedElements.length}</span>
      <span data-testid="tool">{activeTool.type}</span>
      <span data-testid="group-enabled">{String(group.enabled)}</span>
      <span data-testid="group-label">{group.label}</span>
      <span data-testid="stroke">{String(strokeColor.value)}</span>
      <span data-testid="can-undo">{String(canUndo)}</span>
      <span data-testid="meta">
        {commands.getMeta("selectAll")?.viewMode === false ? "no-view" : ""}
      </span>
      <button data-testid="group" onClick={() => group.execute()} />
      <button data-testid="red" onClick={() => strokeColor.set("#e03131")} />
      <button
        data-testid="rectangle"
        onClick={() => setActiveTool({ type: "rectangle" })}
      />
    </div>
  );
};

const text = (testId: string) => screen.getByTestId(testId).textContent;

const renderHostPanel = async () => {
  await render(
    <Excalidraw>
      <HostPanel />
    </Excalidraw>,
  );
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
    await renderHostPanel();

    expect(text("theme")).toBe("light");
    expect(text("selected")).toBe("0");
    expect(text("tool")).toBe("selection");
    expect(text("meta")).toBe("no-view");

    selectTwoRectangles();
    expect(text("selected")).toBe("2");

    fireEvent.click(screen.getByTestId("rectangle"));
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
});
