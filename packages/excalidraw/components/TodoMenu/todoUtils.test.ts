import { newElement, newTextElement } from "@excalidraw/element";

import { getTodoItems, parseTodoText, toggleTodoText } from "./todoUtils";

describe("todo text parsing", () => {
  it("recognizes checked and unchecked Markdown markers", () => {
    expect(parseTodoText("[ ] Write the spec")).toEqual({
      label: "Write the spec",
      checked: false,
    });
    expect(parseTodoText("[x] Ship it")).toEqual({
      label: "Ship it",
      checked: true,
    });
    expect(parseTodoText("[X]")).toEqual({ label: "", checked: true });
  });

  it("uses the unwrapped original text as the task label", () => {
    expect(parseTodoText("[ ] First line\nSecond line")).toEqual({
      label: "First line\nSecond line",
      checked: false,
    });
  });

  it("does not recognize text without a leading Markdown checkbox", () => {
    expect(parseTodoText("  [ ] Indented")).toBeNull();
    expect(parseTodoText("- [ ] List item")).toBeNull();
    expect(parseTodoText("[ ]No separating space")).toBeNull();
    expect(parseTodoText("[y] Invalid marker")).toBeNull();
    expect(parseTodoText("Ordinary text")).toBeNull();
  });

  it("changes only the checkbox marker", () => {
    expect(toggleTodoText("[ ]   Keep spacing", true)).toBe(
      "[x]   Keep spacing",
    );
    expect(toggleTodoText("[X] Done", false)).toBe("[ ] Done");
    expect(toggleTodoText("Ordinary text", true)).toBe("Ordinary text");
  });

  it("collects todo text elements in scene order", () => {
    const first = newTextElement({ x: 0, y: 0, text: "[ ] First" });
    const ordinary = newTextElement({ x: 0, y: 0, text: "Not a task" });
    const second = newTextElement({ x: 0, y: 0, text: "[x] Second" });
    const rectangle = newElement({ type: "rectangle", x: 0, y: 0 });

    expect(getTodoItems([first, ordinary, rectangle, second])).toEqual([
      { element: first, label: "First", checked: false },
      { element: second, label: "Second", checked: true },
    ]);
  });
});
