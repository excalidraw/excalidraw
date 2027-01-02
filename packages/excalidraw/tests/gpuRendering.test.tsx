import { actionClearCanvas, actionToggleGpuRendering } from "../actions";
import { Excalidraw } from "../index";

import { act, render } from "./test-utils";

const { h } = window;

describe("GPU rendering preference", () => {
  beforeEach(async () => {
    Object.defineProperty(navigator, "gpu", { value: {}, configurable: true });
    await render(<Excalidraw />);
  });

  afterEach(() => {
    delete (navigator as any).gpu;
  });

  it("is only offered where the browser has WebGPU", () => {
    const { actionManager } = h.app;
    expect(actionManager.isActionEnabled(actionToggleGpuRendering)).toBe(true);
    delete (navigator as any).gpu;
    expect(actionManager.isActionEnabled(actionToggleGpuRendering)).toBe(false);
  });

  it("stays off when the canvas is cleared or reset", () => {
    const { actionManager, api } = h.app;
    act(() => actionManager.executeAction(actionToggleGpuRendering));
    expect(h.state.gpuRenderingEnabled).toBe(false);
    act(() => actionManager.executeAction(actionClearCanvas));
    expect(h.state.gpuRenderingEnabled).toBe(false);
    act(() => api.resetScene());
    expect(h.state.gpuRenderingEnabled).toBe(false);
  });
});
