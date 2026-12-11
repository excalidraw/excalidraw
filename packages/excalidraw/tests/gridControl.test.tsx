import React from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

import {
  CODES,
  DEFAULT_GRID_DARKNESS,
  GRID_DARKNESS_STEP,
  MAX_GRID_DARKNESS,
  MAX_GRID_SIZE,
  MIN_GRID_DARKNESS,
  MIN_GRID_STEP,
} from "@excalidraw/common";

import { Excalidraw, MainMenu } from "../index";
import { t } from "../i18n";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { getTextEditor } from "./queries/dom";
import { render } from "./test-utils";

const { h } = window;

const getTrigger = () =>
  document.querySelector<HTMLButtonElement>(
    "[data-testid='grid-menu-trigger']",
  )!;
const getMenu = () => document.querySelector<HTMLElement>(".grid-menu");
const getItem = (name: string) =>
  document.querySelector<HTMLButtonElement>(
    `[data-testid='grid-menu-${name}']`,
  )!;

const openMenu = () => {
  fireEvent.click(getTrigger());
  expect(getMenu()).not.toBe(null);
  return getMenu()!;
};

const isDisabled = (element: HTMLElement) =>
  element.hasAttribute("disabled") ||
  element.getAttribute("aria-disabled") === "true" ||
  element.hasAttribute("data-disabled");

describe("grid button and menu", () => {
  beforeAll(() => {
    // radix menus need a ResizeObserver; jsdom has none
    (global as any).ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("is one button, next to the zoom menu, that only opens the menu", () => {
    expect(getTrigger().getAttribute("aria-label")).toBe(
      t("labels.gridSettings"),
    );
    expect(
      getTrigger()
        .closest(".zoom-actions")!
        .querySelector(".zoom-menu-trigger"),
    ).not.toBe(null);
    // no toggle, no caret
    expect(document.querySelector("[data-testid='grid-control-toggle']")).toBe(
      null,
    );

    expect(getMenu()).toBe(null);
    fireEvent.click(getTrigger());
    expect(getMenu()).not.toBe(null);
    expect(h.state.gridModeEnabled).toBe(false);
    fireEvent.click(getTrigger());
    expect(getMenu()).toBe(null);
  });

  describe("menu", () => {
    beforeEach(() => {
      API.setAppState({ gridModeEnabled: true });
    });

    it("lists a + and a − row for darkness, size and step, with shortcuts", () => {
      const menu = openMenu();
      expect(
        [...menu.querySelectorAll("button")].map((item) => [item.textContent]),
      ).toEqual([
        ["Darker gridAlt+K"],
        ["Lighter gridAlt+J"],
        ["Larger gridAlt+M"],
        ["Smaller gridAlt+N"],
        ["Larger stepAlt+."],
        ["Smaller stepAlt+,"],
      ]);
      expect(
        [...menu.querySelectorAll<HTMLElement>("div")].filter(
          (el) => el.style.height === "1px",
        ),
      ).toHaveLength(2);
    });

    it("changes darkness, size and step, staying open", () => {
      openMenu();
      expect(h.state.gridDarkness).toBe(DEFAULT_GRID_DARKNESS);

      fireEvent.click(getItem("increaseGridDarkness"));
      expect(h.state.gridDarkness).toBe(
        DEFAULT_GRID_DARKNESS + GRID_DARKNESS_STEP,
      );
      fireEvent.click(getItem("decreaseGridDarkness"));
      fireEvent.click(getItem("decreaseGridDarkness"));
      expect(h.state.gridDarkness).toBe(
        DEFAULT_GRID_DARKNESS - GRID_DARKNESS_STEP,
      );

      fireEvent.click(getItem("increaseGridSize"));
      expect(h.state.gridSize).toBe(25);
      fireEvent.click(getItem("decreaseGridSize"));
      fireEvent.click(getItem("decreaseGridSize"));
      expect(h.state.gridSize).toBe(15);

      fireEvent.click(getItem("decreaseGridStep"));
      expect(h.state.gridStep).toBe(4);
      fireEvent.click(getItem("increaseGridStep"));
      fireEvent.click(getItem("increaseGridStep"));
      expect(h.state.gridStep).toBe(6);

      expect(getMenu()).not.toBe(null);
    });

    it("disables a row at its limit", () => {
      API.setAppState({
        gridDarkness: MAX_GRID_DARKNESS,
        gridSize: MAX_GRID_SIZE,
        gridStep: MIN_GRID_STEP,
      });
      openMenu();
      expect(isDisabled(getItem("increaseGridDarkness"))).toBe(true);
      expect(isDisabled(getItem("decreaseGridDarkness"))).toBe(false);
      expect(isDisabled(getItem("increaseGridSize"))).toBe(true);
      expect(isDisabled(getItem("decreaseGridStep"))).toBe(true);

      API.setAppState({ gridDarkness: MIN_GRID_DARKNESS, gridSize: 5 });
      expect(isDisabled(getItem("decreaseGridDarkness"))).toBe(true);
      expect(isDisabled(getItem("decreaseGridSize"))).toBe(true);
      expect(isDisabled(getItem("increaseGridSize"))).toBe(false);
    });

    it("moves an off-step size to the next multiple of 5", () => {
      API.setAppState({ gridSize: 23 });
      openMenu();
      fireEvent.click(getItem("increaseGridSize"));
      expect(h.state.gridSize).toBe(25);
      API.setAppState({ gridSize: 23 });
      fireEvent.click(getItem("decreaseGridSize"));
      expect(h.state.gridSize).toBe(20);
    });

    it("closes on Escape and on an outside click", async () => {
      openMenu();
      fireEvent.keyDown(document.body, { key: "Escape" });
      await waitFor(() => expect(getMenu()).toBe(null));
      // and Escape didn't reach the editor
      expect(h.state.gridModeEnabled).toBe(true);

      openMenu();
      fireEvent.pointerDown(document.body);
      await waitFor(() => expect(getMenu()).toBe(null));
    });
  });

  describe("while the grid is hidden", () => {
    it("opens the menu with every row disabled, and says why", () => {
      API.setAppState({ gridModeEnabled: false });
      expect(getTrigger().title).toBe(
        `${t("labels.gridSettings")} (${t("labels.gridHidden")})`,
      );
      const menu = openMenu();
      const rows = menu.querySelectorAll<HTMLElement>("button");
      expect(rows).toHaveLength(6);
      for (const row of rows) {
        expect(isDisabled(row)).toBe(true);
      }
      fireEvent.click(getItem("increaseGridSize"));
      expect(h.state.gridSize).toBe(20);
      // nor did it show the grid
      expect(h.state.gridModeEnabled).toBe(false);
    });
  });
});

describe("grid style in the main menu", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(
      <Excalidraw>
        <MainMenu>
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.ChangeGridStyle />
        </MainMenu>
      </Excalidraw>,
    );
    fireEvent.click(document.querySelector(".main-menu-trigger")!);
  });

  const getTile = (gridStyle: string) =>
    screen.getByTestId(`grid-style-${gridStyle}`) as HTMLButtonElement;

  it("is below the canvas background, with a tile per style", () => {
    const label = screen.getByTestId("grid-style-label");
    expect(label.textContent).toBe(t("labels.gridStyle"));
    expect(
      screen
        .getByTestId("canvas-background-label")
        .compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const tiles = screen
      .getByTestId("grid-style-picker")
      .querySelectorAll("[role='radio']");
    expect([...tiles].map((tile) => tile.getAttribute("aria-label"))).toEqual([
      "Lines",
      "Dots",
      "Ruled",
      "Isometric",
    ]);
    expect(getTile("lines").title).toBe("Lines — Alt+1");
    expect(getTile("isometric").title).toBe("Isometric — Alt+4");
  });

  it("changes the style, once the grid is shown", () => {
    // hidden: the tiles are there, but dimmed and inert
    expect(h.state.gridModeEnabled).toBe(false);
    expect(getTile("dots").disabled).toBe(true);
    fireEvent.click(getTile("dots"));
    expect(h.state.gridStyle).toBe("lines");

    API.setAppState({ gridModeEnabled: true });
    expect(getTile("lines").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(getTile("isometric"));
    expect(h.state.gridStyle).toBe("isometric");
    expect(getTile("isometric").getAttribute("aria-checked")).toBe("true");
    expect(getTile("lines").getAttribute("aria-checked")).toBe("false");
  });
});

describe("grid shortcuts", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  const pressAlt = (code: string) =>
    Keyboard.withModifierKeys({ alt: true }, () => {
      Keyboard.codeDown(code);
    });

  const cases: [string, string, () => unknown][] = [
    ["Alt+2 (dots)", CODES.TWO, () => h.state.gridStyle],
    ["Alt+3 (ruled)", CODES.THREE, () => h.state.gridStyle],
    ["Alt+4 (isometric)", CODES.FOUR, () => h.state.gridStyle],
    ["Alt+G (snap)", CODES.G, () => h.state.gridSnapEnabled],
    ["Alt+J (lighter)", CODES.J, () => h.state.gridDarkness],
    ["Alt+K (darker)", CODES.K, () => h.state.gridDarkness],
    ["Alt+N (smaller)", CODES.N, () => h.state.gridSize],
    ["Alt+M (larger)", CODES.M, () => h.state.gridSize],
    ["Alt+, (smaller step)", CODES.COMMA, () => h.state.gridStep],
    ["Alt+. (larger step)", CODES.PERIOD, () => h.state.gridStep],
  ];

  it.each(cases)("%s changes the grid setting", (_, code, read) => {
    API.setAppState({ gridModeEnabled: true });
    const before = read();
    pressAlt(code);
    expect(read()).not.toEqual(before);
  });

  it("Alt+1 sets the lines style", () => {
    API.setAppState({ gridModeEnabled: true, gridStyle: "dots" });
    pressAlt(CODES.ONE);
    expect(h.state.gridStyle).toBe("lines");
  });

  it.each(cases)(
    "%s does nothing while the grid is hidden",
    (_, code, read) => {
      const before = read();
      pressAlt(code);
      expect(read()).toEqual(before);
      expect(h.state.gridModeEnabled).toBe(false);
    },
  );

  it("needs Alt alone", () => {
    API.setAppState({ gridModeEnabled: true });
    for (const modifiers of [
      {},
      { alt: true, shift: true },
      { alt: true, ctrl: true },
    ]) {
      Keyboard.withModifierKeys(modifiers, () => {
        Keyboard.codeDown(CODES.FOUR);
      });
    }
    expect(h.state.gridStyle).toBe("lines");
  });

  it("is ignored while editing text", async () => {
    API.setAppState({ gridModeEnabled: true });
    UI.clickTool("text");
    new Pointer("mouse").clickAt(100, 100);
    const editor = await getTextEditor();
    fireEvent.keyDown(editor, { code: CODES.FOUR, altKey: true });
    fireEvent.keyDown(editor, { code: CODES.K, altKey: true });
    expect(h.state.gridStyle).toBe("lines");
    expect(h.state.gridDarkness).toBe(DEFAULT_GRID_DARKNESS);
  });

  it("are listed in the help dialog", async () => {
    act(() => {
      h.setState({ openDialog: { name: "help" } });
    });
    const dialog = await screen.findByRole("dialog");
    const keysOf = (label: string) =>
      Array.from(dialog.querySelectorAll(".HelpDialog__shortcut"))
        .find((row) => row.firstElementChild?.textContent === label)
        ?.querySelectorAll("kbd");
    for (const [label, keys] of [
      [t("labels.gridSnapMode"), "Alt G"],
      [t("labels.gridStyleLinesCommand"), "Alt 1"],
      [t("labels.gridStyleIsometricCommand"), "Alt 4"],
      [t("labels.decreaseGridDarkness"), "Alt J"],
      [t("labels.increaseGridDarkness"), "Alt K"],
      [t("labels.decreaseGridSize"), "Alt N"],
      [t("labels.increaseGridSize"), "Alt M"],
      [t("labels.decreaseGridStep"), "Alt ,"],
      [t("labels.increaseGridStep"), "Alt ."],
    ]) {
      const kbds = keysOf(label);
      expect(kbds).toBeDefined();
      expect(Array.from(kbds!, (kbd) => kbd.textContent).join(" ")).toBe(keys);
    }
  });
});
