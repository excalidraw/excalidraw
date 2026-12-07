import { queryByText, queryByTestId } from "@testing-library/react";
import { useMemo } from "react";

import { THEME } from "@excalidraw/common";

import { t } from "../i18n";
import { Excalidraw, Footer, MainMenu } from "../index";
import { actionExportWithDarkMode } from "../actions/actionExport";

import { API } from "./helpers/api";
import {
  act,
  fireEvent,
  toggleMenu,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils";
import { GlobalTestState } from "./test-utils";

import type { ExcalidrawImperativeAPI } from "../types";

const { h } = window;

describe("<Excalidraw/>", () => {
  afterEach(() => {
    const menu = document.querySelector(".dropdown-menu");
    if (menu) {
      toggleMenu(document.querySelector(".excalidraw")!);
    }
  });

  describe("Test zenModeEnabled prop", () => {
    it('should show exit zen mode button when zen mode is set and zen mode option in context menu when zenModeEnabled is "undefined"', async () => {
      const { container } = await render(<Excalidraw />);
      expect(
        container.getElementsByClassName("disable-zen-mode--visible").length,
      ).toBe(0);
      expect(h.state.zenModeEnabled).toBe(false);

      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 1,
        clientY: 1,
      });
      const contextMenu = document.querySelector(".context-menu");
      fireEvent.click(queryByText(contextMenu as HTMLElement, "Zen mode")!);
      expect(h.state.zenModeEnabled).toBe(true);
      expect(container.querySelector(".excalidraw")).toHaveClass(
        "excalidraw--zen-mode",
      );
      expect(
        container.getElementsByClassName("disable-zen-mode--visible").length,
      ).toBe(1);
    });

    it("should not show exit zen mode button and zen mode option in context menu when zenModeEnabled is set", async () => {
      const { container } = await render(<Excalidraw zenModeEnabled={true} />);
      expect(
        container.getElementsByClassName("disable-zen-mode--visible").length,
      ).toBe(0);
      expect(h.state.zenModeEnabled).toBe(true);

      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 1,
        clientY: 1,
      });
      const contextMenu = document.querySelector(".context-menu");
      expect(queryByText(contextMenu as HTMLElement, "Zen mode")).toBe(null);
      expect(h.state.zenModeEnabled).toBe(true);
      expect(
        container.getElementsByClassName("disable-zen-mode--visible").length,
      ).toBe(0);
    });
  });

  it("should render the footer only when Footer is passed as children", async () => {
    //Footer not passed hence it will not render the footer
    let { container } = await render(
      <Excalidraw>
        <div>This is a custom footer</div>
      </Excalidraw>,
    );
    expect(container.querySelector(".footer-center")).toBe(null);

    // Footer passed hence it will render the footer
    ({ container } = await render(
      <Excalidraw>
        <Footer>
          <div>This is a custom footer</div>
        </Footer>
      </Excalidraw>,
    ));
    const footerCenter = container.querySelector(".footer-center");
    expect(footerCenter?.parentElement).toHaveClass("exc-region-bottom-center");
    expect(footerCenter?.closest("footer.exc-region-bottom")).not.toBe(null);
    expect(footerCenter).toMatchInlineSnapshot(
      `
      <div
        class="footer-center zen-mode-transition"
      >
        <div>
          This is a custom footer
        </div>
      </div>
    `,
    );
  });

  describe("Test gridModeEnabled prop", () => {
    it('should show grid mode in context menu when gridModeEnabled is "undefined"', async () => {
      const { container } = await render(<Excalidraw />);
      expect(h.state.gridModeEnabled).toBe(false);

      expect(
        container.getElementsByClassName("disable-zen-mode--visible").length,
      ).toBe(0);
      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 1,
        clientY: 1,
      });
      const contextMenu = document.querySelector(".context-menu");
      fireEvent.click(queryByText(contextMenu as HTMLElement, "Toggle grid")!);
      expect(h.state.gridModeEnabled).toBe(true);
    });

    it('should not show grid mode in context menu when gridModeEnabled is not "undefined"', async () => {
      const { container } = await render(
        <Excalidraw gridModeEnabled={false} />,
      );
      expect(h.state.gridModeEnabled).toBe(false);

      expect(
        container.getElementsByClassName("disable-zen-mode--visible").length,
      ).toBe(0);
      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 1,
        clientY: 1,
      });
      const contextMenu = document.querySelector(".context-menu");
      expect(queryByText(contextMenu as HTMLElement, "Show grid")).toBe(null);
      expect(h.state.gridModeEnabled).toBe(false);
    });
  });

  describe("Test UIOptions prop", () => {
    describe("Test canvasActions", () => {
      it('should render menu with default items when "UIOPtions" is "undefined"', async () => {
        const { container } = await render(
          <Excalidraw UIOptions={undefined} />,
        );
        //open menu
        toggleMenu(container);
        expect(queryByTestId(container, "dropdown-menu")).toMatchSnapshot();
      });

      it("should hide clear canvas button when clearCanvas is false", async () => {
        const { container } = await render(
          <Excalidraw UIOptions={{ canvasActions: { clearCanvas: false } }} />,
        );
        //open menu
        toggleMenu(container);
        expect(queryByTestId(container, "clear-canvas-button")).toBeNull();
      });

      it("should hide export button when export is false", async () => {
        const { container } = await render(
          <Excalidraw UIOptions={{ canvasActions: { export: false } }} />,
        );
        //open menu
        toggleMenu(container);
        expect(queryByTestId(container, "json-export-button")).toBeNull();
      });

      it("should hide 'Save as image' button when 'saveAsImage' is false", async () => {
        const { container } = await render(
          <Excalidraw UIOptions={{ canvasActions: { saveAsImage: false } }} />,
        );
        //open menu
        toggleMenu(container);
        expect(queryByTestId(container, "image-export-button")).toBeNull();
      });

      it("should hide the canvas background picker even if passed if the `canvasActions.changeViewBackgroundColor` is set to false", async () => {
        const { container } = await render(
          <Excalidraw
            UIOptions={{ canvasActions: { changeViewBackgroundColor: false } }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>
          </Excalidraw>,
        );
        //open menu
        toggleMenu(container);
        expect(queryByTestId(container, "canvas-background-label")).toBeNull();
        expect(queryByTestId(container, "canvas-background-picker")).toBeNull();
      });

      it("should hide the theme toggle when theme is false", async () => {
        const { container } = await render(
          <Excalidraw UIOptions={{ canvasActions: { toggleTheme: false } }} />,
        );
        //open menu
        toggleMenu(container);
        expect(queryByTestId(container, "toggle-dark-mode")).toBeNull();
      });

      it("should not render default items in custom menu even if passed if the prop in `canvasActions` is set to false", async () => {
        const { container } = await render(
          <Excalidraw UIOptions={{ canvasActions: { loadScene: false } }}>
            <MainMenu>
              <MainMenu.ItemCustom>
                <button
                  style={{ height: "2rem" }}
                  onClick={() => window.alert("custom menu item")}
                >
                  custom item
                </button>
              </MainMenu.ItemCustom>
              <MainMenu.DefaultItems.LoadScene />
            </MainMenu>
          </Excalidraw>,
        );
        //open menu
        toggleMenu(container);
        // load button shouldn't be rendered since `UIActions.canvasActions.loadScene` is `false`
        expect(queryByTestId(container, "load-button")).toBeNull();
      });
    });
  });

  describe("Test theme prop", () => {
    it("should not show theme toggle when the theme prop is defined", async () => {
      const { container } = await render(<Excalidraw theme={THEME.DARK} />);

      expect(h.state.theme).toBe(THEME.DARK);
      //open menu
      toggleMenu(container);
      expect(queryByTestId(container, "toggle-dark-mode")).toBe(null);
    });

    it("should show theme mode toggle when `UIOptions.canvasActions.toggleTheme` is true", async () => {
      const { container } = await render(
        <Excalidraw
          theme={THEME.DARK}
          UIOptions={{ canvasActions: { toggleTheme: true } }}
        />,
      );
      expect(h.state.theme).toBe(THEME.DARK);
      //open menu
      toggleMenu(container);
      const darkModeToggle = queryByTestId(container, "toggle-dark-mode");
      expect(darkModeToggle).toBeTruthy();
    });

    it("should sync export theme with the UI theme when there is no session override", async () => {
      await render(<Excalidraw theme={THEME.DARK} />);

      expect(h.state.exportWithDarkMode).toBe(true);

      act(() => {
        h.setState({ exportWithDarkMode: false });
      });

      await waitFor(() => {
        expect(h.state.exportWithDarkMode).toBe(true);
      });
    });

    it("should keep the export theme override for the current session", async () => {
      await render(<Excalidraw theme={THEME.LIGHT} />);

      act(() => {
        (h.app as any).actionManager.executeAction(
          actionExportWithDarkMode,
          "ui",
          true,
        );
      });

      expect(h.app.sessionExportThemeOverride).toBe(THEME.DARK);
      expect(h.state.exportWithDarkMode).toBe(true);

      act(() => {
        h.setState({ theme: THEME.DARK });
      });

      act(() => {
        h.setState({ theme: THEME.LIGHT });
      });

      await waitFor(() => {
        expect(h.state.exportWithDarkMode).toBe(true);
      });
    });
  });

  describe("Test name prop", () => {
    it("should allow editing name", async () => {
      const { container } = await render(<Excalidraw />);
      //open menu
      toggleMenu(container);
      fireEvent.click(queryByTestId(container, "image-export-button")!);
      const textInput: HTMLInputElement | null = document.querySelector(
        ".ImageExportModal .ImageExportModal__preview__filename .TextInput",
      );
      expect(textInput?.value).toContain(`${t("labels.untitled")}`);
      expect(textInput?.nodeName).toBe("INPUT");
    });

    it('should set the name when the name prop is present"', async () => {
      const name = "test";
      const { container } = await render(<Excalidraw name={name} />);
      //open menu
      toggleMenu(container);
      await fireEvent.click(queryByTestId(container, "image-export-button")!);
      const textInput = document.querySelector(
        ".ImageExportModal .ImageExportModal__preview__filename .TextInput",
      ) as HTMLInputElement;
      expect(textInput?.value).toEqual(name);
      expect(textInput?.nodeName).toBe("INPUT");
    });
  });

  describe("Test autoFocus prop", () => {
    it("should not focus when autoFocus is false", async () => {
      const { container } = await render(<Excalidraw />);

      expect(
        container.querySelector(".excalidraw") === document.activeElement,
      ).toBe(false);
    });

    it("should focus when autoFocus is true", async () => {
      const { container } = await render(<Excalidraw autoFocus={true} />);

      expect(
        container.querySelector(".excalidraw") === document.activeElement,
      ).toBe(true);
    });
  });

  describe("<MainMenu/>", () => {
    it("should render main menu with host menu items if passed from host", async () => {
      const { container } = await render(
        <Excalidraw>
          <MainMenu>
            <MainMenu.Item onSelect={() => window.alert("Clicked")}>
              Click me
            </MainMenu.Item>
            <MainMenu.ItemLink href="blog.excalidaw.com">
              Excalidraw blog
            </MainMenu.ItemLink>
            <MainMenu.ItemCustom>
              <button
                style={{ height: "2rem" }}
                onClick={() => window.alert("custom menu item")}
              >
                custom menu item
              </button>
            </MainMenu.ItemCustom>
            <MainMenu.DefaultItems.Help />
          </MainMenu>
        </Excalidraw>,
      );
      //open menu
      toggleMenu(container);
      expect(queryByTestId(container, "dropdown-menu")).toMatchSnapshot();
    });

    it("should update themeToggle text even if MainMenu memoized", async () => {
      const CustomExcalidraw = () => {
        const customMenu = useMemo(() => {
          return (
            <MainMenu>
              <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
            </MainMenu>
          );
        }, []);

        return <Excalidraw>{customMenu}</Excalidraw>;
      };

      const { container } = await render(<CustomExcalidraw />);
      //open menu
      toggleMenu(container);

      expect(h.state.theme).toBe(THEME.LIGHT);

      expect(
        queryByTestId(container, "toggle-dark-mode")?.textContent,
      ).toContain(t("buttons.darkMode"));

      fireEvent.click(queryByTestId(container, "toggle-dark-mode")!);

      expect(
        queryByTestId(container, "toggle-dark-mode")?.textContent,
      ).toContain(t("buttons.lightMode"));
    });

    it("should call onThemeChange instead of mutating theme when defined", async () => {
      const onThemeChange = vi.fn();
      const { container } = await render(
        <Excalidraw theme={THEME.LIGHT} onThemeChange={onThemeChange} />,
      );

      //open menu
      toggleMenu(container);
      fireEvent.click(queryByTestId(container, "toggle-dark-mode")!);

      expect(onThemeChange).toHaveBeenCalledWith(THEME.DARK);
      expect(h.state.theme).toBe(THEME.LIGHT);
    });
  });

  // after the <MainMenu/> snapshot: every render shifts the `useId` values in it
  describe("Test UIOptions save actions", () => {
    it.each([true, false])(
      "should offer saving to a file in the save dialog only when `export.saveFileToDisk` is true (%s)",
      async (saveFileToDisk) => {
        await render(
          <Excalidraw
            UIOptions={{ canvasActions: { export: { saveFileToDisk } } }}
          />,
        );
        API.setAppState({ openDialog: { name: "jsonExport" } });

        expect(document.querySelector(".ExportDialog--json")).not.toBeNull();
        expect(
          !!document.querySelector(
            `[aria-label="${t("exportDialog.disk_button")}"]`,
          ),
        ).toBe(saveFileToDisk);
      },
    );

    it.each([true, false])(
      "should show the save button in the main menu only when `saveToActiveFile` is true (%s)",
      async (saveToActiveFile) => {
        const { container } = await render(
          <Excalidraw UIOptions={{ canvasActions: { saveToActiveFile } }} />,
        );
        // the button is only offered for a scene opened from a file
        API.setAppState({ fileHandle: {} as FileSystemFileHandle });

        toggleMenu(container);
        expect(!!queryByTestId(container, "save-button")).toBe(
          saveToActiveFile,
        );
      },
    );
  });

  it("should apply a custom class name to the editor root", async () => {
    const { container } = await render(
      <Excalidraw className="custom-excalidraw" />,
    );

    expect(container.querySelector(".excalidraw")).toHaveClass(
      "custom-excalidraw",
    );
  });

  it("clears only the editor that opened the clear canvas dialog", async () => {
    const firstElement = API.createElement({ type: "rectangle" });
    const secondElement = API.createElement({ type: "ellipse" });
    const firstAPI = vi.fn<(api: ExcalidrawImperativeAPI) => void>();
    const secondAPI = vi.fn<(api: ExcalidrawImperativeAPI) => void>();

    const { getByTestId } = await render(
      <>
        <div data-testid="first-editor">
          <Excalidraw
            initialData={{ elements: [firstElement] }}
            onInitialize={firstAPI}
          />
        </div>
        <Excalidraw
          initialData={{ elements: [secondElement] }}
          onInitialize={secondAPI}
        />
      </>,
    );

    await waitFor(() => {
      expect(firstAPI.mock.calls[0]?.[0].getSceneElements()).toHaveLength(1);
      expect(secondAPI.mock.calls[0]?.[0].getSceneElements()).toHaveLength(1);
    });

    const firstEditor = getByTestId("first-editor");
    toggleMenu(firstEditor);
    fireEvent.click(within(firstEditor).getByTestId("clear-canvas-button"));

    expect(screen.queryAllByRole("dialog")).toHaveLength(1);
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: t("clearCanvasDialog.title"),
      }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: t("buttons.confirm") }),
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(firstAPI.mock.calls[0]?.[0].getSceneElements()).toEqual([]);
    expect(
      secondAPI.mock.calls[0]?.[0].getSceneElements().map(({ id }) => id),
    ).toEqual([secondElement.id]);
  });
});
