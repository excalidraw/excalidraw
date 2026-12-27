import React from "react";
import { act } from "@testing-library/react";
import { vi } from "vitest";

import { KEYS } from "@excalidraw/common";

import { defaultLang, setLanguage } from "../../i18n";
import { Excalidraw, MainMenu } from "../../index";
import { Keyboard } from "../../tests/helpers/ui";
import {
  render,
  waitFor,
  getByTestId,
  fireEvent,
} from "../../tests/test-utils";

describe("Test <DropdownMenu/>", () => {
  const originalInnerWidth = window.innerWidth;
  const originalClientWidthDesc = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientWidth",
  );
  const originalClientHeightDesc = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientHeight",
  );

  afterEach(async () => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    if (originalClientWidthDesc) {
      Object.defineProperty(
        document.documentElement,
        "clientWidth",
        originalClientWidthDesc,
      );
    } else {
      delete (document.documentElement as { clientWidth?: number }).clientWidth;
    }
    if (originalClientHeightDesc) {
      Object.defineProperty(
        document.documentElement,
        "clientHeight",
        originalClientHeightDesc,
      );
    } else {
      delete (document.documentElement as { clientHeight?: number })
        .clientHeight;
    }
    await act(async () => {
      await setLanguage(defaultLang);
    });
  });
  it("closes on Escape", async () => {
    const { container } = await render(<Excalidraw />);

    expect(window.h.state.openMenu).toBe(null);

    fireEvent.click(getByTestId(container, "main-menu-trigger"));
    expect(window.h.state.openMenu).toBe("canvas");

    await waitFor(() => {
      Keyboard.keyDown(KEYS.ESCAPE);
      expect(window.h.state.openMenu).toBe(null);
    });
  });

  it.each([
    ["main menu", '[data-testid="main-menu-trigger"]'],
    ["more tools", ".App-toolbar__extra-tools-trigger"],
  ])(
    "closes %s on outside pointer and touch events after reopening",
    async (_, triggerSelector) => {
      const { container } = await render(<Excalidraw />);
      const trigger = container.querySelector<HTMLElement>(triggerSelector)!;
      const canvas = container.querySelector<HTMLCanvasElement>("canvas")!;
      const toolbar = getByTestId(container, "toolbar-rectangle");

      for (const outsideTarget of [canvas, toolbar]) {
        for (const event of [fireEvent.pointerDown, fireEvent.touchStart]) {
          fireEvent.click(trigger);
          await waitFor(() => {
            expect(
              container.querySelector('[data-testid="dropdown-menu"]'),
            ).not.toBeNull();
          });

          event(outsideTarget);
          await waitFor(() => {
            expect(
              container.querySelector('[data-testid="dropdown-menu"]'),
            ).toBeNull();
          });
        }
      }
    },
  );

  const makeRect = (
    left: number,
    top: number,
    width: number,
    height: number,
  ): DOMRect =>
    ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => {},
    } as DOMRect);

  const parseTranslateX = (transform: string) => {
    const match = transform.match(/translate(?:3d)?\(([-\d.]+)px/);
    return match ? Number(match[1]) : null;
  };

  it.each([
    {
      name: "opens Preferences submenu to the right in wide LTR (en)",
      langCode: "en",
      viewportWidth: 1200,
      mainMenuLeft: 16,
      expectedSide: "right",
      expectedDir: "ltr",
      expectedSubmenuLeft: 252, // mainMenuRight (248) + BASE_SIDE_OFFSET (4)
    },
    {
      name: "opens Preferences submenu to the left in wide RTL (ar-SA)",
      langCode: "ar-SA",
      viewportWidth: 1200,
      mainMenuLeft: 952,
      expectedSide: "left",
      expectedDir: "rtl",
      expectedSubmenuLeft: 728, // mainMenuLeft (952) - BASE_SIDE_OFFSET (4) - submenuWidth (220)
    },
    {
      name: "opens Preferences submenu to the left in other RTL languages (he-IL)",
      langCode: "he-IL",
      viewportWidth: 1200,
      mainMenuLeft: 952,
      expectedSide: "left",
      expectedDir: "rtl",
      expectedSubmenuLeft: 728,
    },
    {
      name: "keeps Preferences submenu inside narrow viewport in LTR (en)",
      langCode: "en",
      viewportWidth: 375,
      mainMenuLeft: 16,
      expectedSide: "right",
      expectedDir: "ltr",
      expectedSubmenuLeft: 151, // 248 + (127 - 220 - 4)
    },
    {
      name: "keeps Preferences submenu inside narrow viewport in RTL (ar-SA)",
      langCode: "ar-SA",
      viewportWidth: 375,
      mainMenuLeft: 127,
      expectedSide: "left",
      expectedDir: "rtl",
      expectedSubmenuLeft: 4, // 127 - (127 - 220 - 4) - 220
    },
  ])(
    "$name",
    async ({
      langCode,
      viewportWidth,
      mainMenuLeft,
      expectedSide,
      expectedDir,
      expectedSubmenuLeft,
    }) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: viewportWidth,
      });
      Object.defineProperty(document.documentElement, "clientWidth", {
        configurable: true,
        get: () => viewportWidth,
      });
      Object.defineProperty(document.documentElement, "clientHeight", {
        configurable: true,
        get: () => 800,
      });

      const mainMenuWidth = 232;
      const submenuWidth = 220;

      const getMockDimensions = (el: HTMLElement) => {
        if (el.classList.contains("dropdown-menu__submenu-trigger")) {
          return makeRect(mainMenuLeft, 100, mainMenuWidth, 32);
        }
        if (
          el.classList.contains("excalidraw-main-menu-preferences-submenu") ||
          el.hasAttribute("data-radix-popper-content-wrapper")
        ) {
          return makeRect(0, 0, submenuWidth, 300);
        }
        if (el.classList.contains("dropdown-menu-container")) {
          return makeRect(mainMenuLeft, 60, mainMenuWidth, 360);
        }
        return null;
      };

      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect",
      ).mockImplementation(function (this: HTMLElement) {
        return getMockDimensions(this) ?? makeRect(0, 0, 0, 0);
      });
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
        function (this: HTMLElement) {
          return getMockDimensions(this)?.width ?? 0;
        },
      );
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
        function (this: HTMLElement) {
          return getMockDimensions(this)?.height ?? 0;
        },
      );

      const { container } = await render(
        <Excalidraw langCode={langCode}>
          <MainMenu>
            <MainMenu.DefaultItems.Preferences />
          </MainMenu>
        </Excalidraw>,
      );

      await waitFor(() => {
        expect(document.documentElement.dir).toBe(expectedDir);
      });

      fireEvent.click(getByTestId(container, "main-menu-trigger"));
      const mainMenu = await waitFor(() => {
        const el = container.querySelector<HTMLElement>(
          '[data-testid="dropdown-menu"]',
        );
        expect(el).not.toBeNull();
        return el!;
      });

      expect(mainMenu.getAttribute("dir")).toBe(expectedDir);

      const preferencesTrigger = mainMenu.querySelector<HTMLElement>(
        ".dropdown-menu__submenu-trigger",
      )!;
      expect(preferencesTrigger).not.toBeNull();
      fireEvent.click(preferencesTrigger);

      const submenu = await waitFor(() => {
        const el = container.querySelector<HTMLElement>(
          ".excalidraw-main-menu-preferences-submenu",
        );
        expect(el).not.toBeNull();
        return el!;
      });

      expect(submenu.getAttribute("dir")).toBe(expectedDir);
      expect(submenu.getAttribute("data-side")).toBe(expectedSide);

      const popperWrapper = submenu.closest<HTMLElement>(
        "[data-radix-popper-content-wrapper]",
      )!;
      await waitFor(() => {
        const x = parseTranslateX(popperWrapper.style.transform);
        expect(x).not.toBeNull();
        expect(x).toBe(expectedSubmenuLeft);
      });
    },
  );
});
