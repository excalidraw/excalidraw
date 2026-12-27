import { Excalidraw, Region } from "@excalidraw/excalidraw";
import { getSceneAttributionLayout } from "@excalidraw/excalidraw/scene/export";
import {
  CORNER_WATERMARK_COLOR,
  CORNER_WATERMARK_OPACITY,
  EXPORT_WATERMARK_TEXT,
} from "@excalidraw/excalidraw/scene/exportAttribution";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import {
  act,
  fireEvent,
  render,
  unmountComponent,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import { BoardWatermark } from "../components/BoardWatermark";
import {
  WATERMARK_TOGGLE_HINT,
  WATERMARK_TOGGLE_LABEL,
  WatermarkToggle,
} from "../components/WatermarkToggle";

const { h } = window;

const toggle = () =>
  document.querySelector<HTMLLabelElement>('[data-testid="watermark-toggle"]');
const switchInput = () =>
  document.querySelector<HTMLInputElement>("#watermark-toggle-switch");
const watermark = () =>
  document.querySelector<SVGSVGElement>('[data-testid="board-watermark"]');

const addShapes = () =>
  act(() => {
    API.updateScene({
      elements: [
        API.createElement({
          type: "rectangle",
          x: 0,
          y: 0,
          width: 400,
          height: 100,
        }),
        API.createElement({
          type: "rectangle",
          x: 0,
          y: 200,
          width: 100,
          height: 100,
        }),
      ],
    });
  });

describe("WatermarkToggle and BoardWatermark", () => {
  let saEvent: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    unmountComponent();
    vi.stubEnv("VITE_APP_ENABLE_TRACKING", "true");
    saEvent = vi.fn();
    window.sa_event = saEvent;
    await render(
      <Excalidraw>
        <BoardWatermark />
        <Region area="top-right">
          <Region.Item>
            <WatermarkToggle />
          </Region.Item>
        </Region>
      </Excalidraw>,
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    window.sa_event = undefined as unknown as Function;
  });

  it("has a visible label and a plain hint", () => {
    expect(toggle()).not.toBeNull();
    expect(toggle()!.textContent).toContain(WATERMARK_TOGGLE_LABEL);
    expect(switchInput()!.getAttribute("title")).toBe(WATERMARK_TOGGLE_HINT);
    expect(WATERMARK_TOGGLE_HINT).toContain(EXPORT_WATERMARK_TEXT);
  });

  it("shows no link next to the switch", () => {
    expect(toggle()!.querySelector("a")).toBeNull();
  });

  it("flips the watermark and counts it as source:canvas", async () => {
    act(() => API.setAppState({ exportWithAttribution: true }));
    await waitFor(() => expect(switchInput()!.checked).toBe(true));

    fireEvent.click(switchInput()!);
    await waitFor(() => expect(h.state.exportWithAttribution).toBe(false));
    expect(saEvent).toHaveBeenLastCalledWith(
      "toggleAttribution",
      expect.objectContaining({
        category: "export",
        label: expect.stringContaining("attribution:off | source:canvas"),
      }),
    );

    fireEvent.click(switchInput()!);
    await waitFor(() => expect(h.state.exportWithAttribution).toBe(true));
    expect(saEvent).toHaveBeenLastCalledWith(
      "toggleAttribution",
      expect.objectContaining({
        label: expect.stringContaining("attribution:on | source:canvas"),
      }),
    );
  });

  it("shows the badge on the board only while the watermark is on", async () => {
    act(() => API.setAppState({ exportWithAttribution: true }));
    addShapes();
    await waitFor(() => expect(watermark()).not.toBeNull());
    expect(watermark()!.textContent).toBe(EXPORT_WATERMARK_TEXT);
    expect(watermark()!.getAttribute("aria-hidden")).toBe("true");

    fireEvent.click(switchInput()!);
    await waitFor(() => expect(watermark()).toBeNull());
  });

  it("puts the board badge where the export puts it", async () => {
    act(() =>
      API.setAppState({
        exportWithAttribution: true,
        scrollX: 30,
        scrollY: 40,
        zoom: { value: 2 as any },
      }),
    );
    addShapes();
    await waitFor(() => expect(watermark()).not.toBeNull());
    const layout = getSceneAttributionLayout(
      h.app.scene.getNonDeletedElements(),
    )!;
    expect(layout.placement).toBe("bottom-right");
    expect(parseFloat(watermark()!.style.left)).toBeCloseTo(
      (layout.sceneX + 30) * 2,
    );
    expect(parseFloat(watermark()!.style.top)).toBeCloseTo(
      (layout.sceneY + 40) * 2,
    );
  });

  it("draws the board badge small, grey and see-through, like the export", async () => {
    act(() => API.setAppState({ exportWithAttribution: true }));
    addShapes();
    await waitFor(() => expect(watermark()).not.toBeNull());
    expect(EXPORT_WATERMARK_TEXT).toBe("Made with Excalidraw");
    expect(watermark()!.getAttribute("opacity")).toBe(
      String(CORNER_WATERMARK_OPACITY),
    );
    for (const el of watermark()!.querySelectorAll("path, text")) {
      expect(el.getAttribute("fill")).toBe(CORNER_WATERMARK_COLOR);
    }
  });

  it("hides the board badge while the export uses the centre mark", async () => {
    act(() =>
      API.setAppState({
        exportWithAttribution: true,
        exportAttributionStyle: "center",
      }),
    );
    addShapes();
    await waitFor(() => expect(switchInput()!.checked).toBe(true));
    expect(watermark()).toBeNull();
  });
});
