import { DEFAULT_SIDEBAR, KEYS } from "@excalidraw/common";
import { getFrameLikeTitle, newFrameElement } from "@excalidraw/element";
import {
  Excalidraw,
  ExcalidrawAPIProvider,
  useExcalidrawAPI,
} from "@excalidraw/excalidraw";
import {
  act,
  fireEvent,
  render,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";
import { useEffect } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { Provider, appJotaiStore } from "../app-jotai";
import { AppSidebar } from "../components/AppSidebar";
import { PresenterOverlay } from "../components/Presentation/PresenterOverlay";
import {
  INITIAL_PRESENTATION_STATE,
  presentationStateAtom,
} from "../components/Presentation/presentationState";
import {
  PRESENTATION_SIDEBAR_TAB,
  buildRenamedFrameElements,
  buildReorderedFrameElements,
  buildUpdatedFrameNotesElements,
  createSlideFrameElement,
  getFramePresentationData,
  getOrderedSlideFrames,
  reorderSlideIds,
} from "../components/Presentation/presentationUtils";

const createTestFrame = (opts: {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  name?: string;
  customData?: Record<string, any>;
}) => {
  const frame = newFrameElement({
    x: opts.x,
    y: opts.y,
    width: opts.width ?? 800,
    height: opts.height ?? 450,
    name: opts.name,
    customData: opts.customData,
  });

  return { ...frame, id: opts.id };
};

const TestPresentationApp = ({
  onReady,
}: {
  onReady?: (api: ExcalidrawImperativeAPI) => void;
}) => {
  const api = useExcalidrawAPI();

  useEffect(() => {
    if (api) {
      onReady?.(api);
    }
  }, [api, onReady]);

  return (
    <div className="excalidraw-app" style={{ height: "100%" }}>
      <Excalidraw>
        <AppSidebar />
        <PresenterOverlay />
      </Excalidraw>
    </div>
  );
};

describe("presentationUtils", () => {
  it("orders unordered frames by reading rows and prioritizes explicit slide order", () => {
    const f1 = createTestFrame({
      id: "f1",
      x: 900,
      y: 20,
      name: "Row 1 Right",
    });
    const f2 = createTestFrame({ id: "f2", x: 0, y: 0, name: "Row 1 Left" });
    const f3 = createTestFrame({ id: "f3", x: 0, y: 600, name: "Row 2" });
    const f4 = createTestFrame({
      id: "f4",
      x: 2000,
      y: 2000,
      name: "Explicit First",
      customData: { presentation: { order: 0 } },
    });

    expect(getOrderedSlideFrames([f1, f2, f3, f4]).map((f) => f.id)).toEqual([
      "f4",
      "f2",
      "f1",
      "f3",
    ]);
  });

  it("reorders slides, updates speaker notes, and renames frames while preserving customData", () => {
    const f1 = createTestFrame({
      id: "f1",
      x: 0,
      y: 0,
      name: "Intro",
      customData: { tag: "keep" },
    });
    const f2 = createTestFrame({ id: "f2", x: 900, y: 0, name: "Details" });

    const nextIds = reorderSlideIds(["f1", "f2"], 1, 0);
    expect(nextIds).toEqual(["f2", "f1"]);

    const reordered = buildReorderedFrameElements([f1, f2], nextIds);
    expect(getOrderedSlideFrames(reordered).map((f) => f.id)).toEqual([
      "f2",
      "f1",
    ]);

    const withNotes = buildUpdatedFrameNotesElements(
      reordered,
      "f1",
      "Mention key metrics",
    );
    const updatedF1 = withNotes.find((el) => el.id === "f1")!;
    expect(updatedF1.customData).toEqual({
      tag: "keep",
      presentation: { order: 1, notes: "Mention key metrics" },
    });
    expect(getFramePresentationData(updatedF1 as any)).toEqual({
      order: 1,
      notes: "Mention key metrics",
    });

    const renamed = buildRenamedFrameElements(withNotes, "f1", "  Overview  ");
    expect(getFrameLikeTitle(renamed.find((el) => el.id === "f1") as any)).toBe(
      "Overview",
    );
  });

  it("creates new slide frames centered or beside the last slide", () => {
    const first = createSlideFrameElement([], {
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 as any },
      width: 1200,
      height: 800,
      offsetLeft: 0,
      offsetTop: 0,
    });
    expect(first.name).toBe("Slide 1");
    expect(first.width).toBe(960);
    expect(first.height).toBe(540);

    const second = createSlideFrameElement([first], {
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 as any },
      width: 1200,
      height: 800,
      offsetLeft: 0,
      offsetTop: 0,
    });
    expect(second.name).toBe("Slide 2");
    expect(second.x).toBe(first.x + first.width + 80);
    expect(second.y).toBe(first.y);
  });
});

describe("PresentationMode UI", () => {
  beforeEach(() => {
    appJotaiStore.set(presentationStateAtom, INITIAL_PRESENTATION_STATE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("replaces the promo tab with a working slide deck, drag reorder, rename, and notes", async () => {
    let excalidrawAPI!: ExcalidrawImperativeAPI;

    await render(
      <Provider store={appJotaiStore}>
        <ExcalidrawAPIProvider>
          <TestPresentationApp onReady={(api) => (excalidrawAPI = api)} />
        </ExcalidrawAPIProvider>
      </Provider>,
    );

    await waitFor(() => expect(excalidrawAPI).toBeDefined());

    act(() => {
      excalidrawAPI.toggleSidebar({
        name: DEFAULT_SIDEBAR.name,
        tab: PRESENTATION_SIDEBAR_TAB,
        force: true,
      });
    });

    // Empty state replaces the old promo copy
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-empty"]'),
      ).not.toBeNull(),
    );
    expect(document.body.textContent).not.toContain(
      "Create presentation with Excalidraw+",
    );

    // Create two slide frames
    fireEvent.click(
      document.querySelector(
        '[data-testid="presentation-create-first-slide"]',
      )!,
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-slide-count"]')
          ?.textContent,
      ).toBe("1 / 1"),
    );

    fireEvent.click(
      document.querySelector('[data-testid="presentation-add-slide"]')!,
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-slide-count"]')
          ?.textContent,
      ).toBe("2 / 2"),
    );

    // Rename Slide 2 inline
    fireEvent.click(
      document.querySelector('[data-testid="presentation-rename-slide-1"]')!,
    );
    const renameInput = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>(
        '[data-testid="presentation-slide-rename-input"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.change(renameInput, { target: { value: "Architecture" } });
    fireEvent.keyDown(renameInput, { key: KEYS.ENTER });

    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-slide-item-1"]')
          ?.textContent,
      ).toContain("Architecture"),
    );

    // Add speaker notes to Slide 2
    const notesArea = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="presentation-speaker-notes"]',
    )!;
    fireEvent.change(notesArea, {
      target: { value: "Explain event bus and sync flow" },
    });
    fireEvent.blur(notesArea);

    await waitFor(() => {
      const frames = getOrderedSlideFrames(excalidrawAPI.getSceneElements());
      expect(getFramePresentationData(frames[1]).notes).toBe(
        "Explain event bus and sync flow",
      );
    });

    // Drag Slide 2 ("Architecture") before Slide 1
    const slide0 = document.querySelector<HTMLElement>(
      '[data-testid="presentation-slide-item-0"]',
    )!;
    const slide1 = document.querySelector<HTMLElement>(
      '[data-testid="presentation-slide-item-1"]',
    )!;
    const slide1Id = slide1.dataset.slideId!;

    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      setData: vi.fn(),
      getData: vi.fn().mockReturnValue(slide1Id),
    };

    fireEvent.dragStart(slide1, { dataTransfer });
    fireEvent.dragOver(slide0, { clientY: 0, dataTransfer });
    fireEvent.drop(slide0, { clientY: 0, dataTransfer });
    fireEvent.dragEnd(slide1);

    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-slide-item-0"]')
          ?.textContent,
      ).toContain("Architecture"),
    );

    // Move Architecture back down via the accessible button
    fireEvent.click(
      document.querySelector('[data-testid="presentation-move-down-0"]')!,
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-slide-item-1"]')
          ?.textContent,
      ).toContain("Architecture"),
    );
  });

  it("supports presenter mode with arrow-key navigation, speaker notes, and clean exit", async () => {
    let excalidrawAPI!: ExcalidrawImperativeAPI;

    await render(
      <Provider store={appJotaiStore}>
        <ExcalidrawAPIProvider>
          <TestPresentationApp onReady={(api) => (excalidrawAPI = api)} />
        </ExcalidrawAPIProvider>
      </Provider>,
    );

    await waitFor(() => expect(excalidrawAPI).toBeDefined());

    const frame1 = createTestFrame({
      id: "slide-1",
      x: 0,
      y: 0,
      name: "Agenda",
      customData: { presentation: { order: 0, notes: "Welcome everyone" } },
    });
    const frame2 = createTestFrame({
      id: "slide-2",
      x: 1000,
      y: 0,
      name: "Roadmap",
      customData: { presentation: { order: 1, notes: "Q3 milestones" } },
    });

    const appHost = document.querySelector<HTMLElement>(".excalidraw-app")!;
    appHost.requestFullscreen = vi.fn().mockResolvedValue(undefined);

    act(() => {
      excalidrawAPI.updateScene({ elements: [frame1, frame2] });
      excalidrawAPI.toggleSidebar({
        name: DEFAULT_SIDEBAR.name,
        tab: PRESENTATION_SIDEBAR_TAB,
        force: true,
      });
    });

    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presentation-start-btn"]'),
      ).not.toBeNull(),
    );

    const setViewportSpy = vi.spyOn(excalidrawAPI, "setViewport");

    // Start presenter mode
    fireEvent.click(
      document.querySelector('[data-testid="presentation-start-btn"]')!,
    );

    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presenter-overlay"]'),
      ).not.toBeNull(),
    );
    expect(appHost.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(excalidrawAPI.getAppState().zenModeEnabled).toBe(true);
    expect(excalidrawAPI.getAppState().viewModeEnabled).toBe(true);
    expect(excalidrawAPI.getAppState().openSidebar).toBeNull();
    expect(
      document.querySelector('[data-testid="presenter-slide-counter"]')
        ?.textContent,
    ).toBe("1 / 2");

    // Toggle speaker notes with 'n' key
    // Toggle speaker notes using the presenter HUD button
    fireEvent.click(
      document.querySelector('[data-testid="presenter-notes-toggle"]')!,
    );

    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presenter-notes-toggle"]'),
      ).toHaveAttribute("aria-pressed", "true"),
    );

    await waitFor(() =>
      expect(
        document.querySelector(".presenter-notes-card")?.textContent,
      ).toContain("Welcome everyone"),
    );

    // Navigate forward with ArrowRight
    fireEvent.keyDown(window, { key: KEYS.ARROW_RIGHT });
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presenter-slide-counter"]')
          ?.textContent,
      ).toBe("2 / 2"),
    );
    expect(
      document.querySelector(".presenter-notes-card")?.textContent,
    ).toContain("Q3 milestones");
    expect(setViewportSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({ id: "slide-2" }),
        fit: "contain",
        animation: true,
      }),
    );

    // Navigate back with ArrowLeft
    fireEvent.keyDown(window, { key: KEYS.ARROW_LEFT });
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presenter-slide-counter"]')
          ?.textContent,
      ).toBe("1 / 2"),
    );

    // Exit presenter mode with Escape
    fireEvent.keyDown(window, { key: KEYS.ESCAPE });
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="presenter-overlay"]'),
      ).toBeNull(),
    );

    expect(excalidrawAPI.getAppState().zenModeEnabled).toBe(false);
    expect(excalidrawAPI.getAppState().viewModeEnabled).toBe(false);
    expect(excalidrawAPI.getAppState().openSidebar).toEqual({
      name: DEFAULT_SIDEBAR.name,
      tab: PRESENTATION_SIDEBAR_TAB,
    });
    expect(excalidrawAPI.getAppState().scrollConstraints).toBeNull();
  });
});
