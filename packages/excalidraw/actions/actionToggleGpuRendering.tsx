import { CaptureUpdateAction } from "@excalidraw/history";

import { boltIcon } from "../components/icons";
import { hasWebGPU } from "../renderer/blood";

import { register } from "./register";

export const actionToggleGpuRendering = register({
  name: "gpuRendering",
  label: "labels.gpuRendering",
  icon: boltIcon,
  keywords: ["webgpu", "hardware", "acceleration", "performance", "canvas"],
  viewMode: true,
  trackEvent: {
    category: "canvas",
    predicate: (appState) => !appState.gpuRenderingEnabled,
  },
  perform(elements, appState) {
    return {
      appState: {
        ...appState,
        gpuRenderingEnabled: !this.checked!(appState),
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    };
  },
  checked: (appState) => appState.gpuRenderingEnabled,
  // without it there is nothing to choose
  predicate: (elements, appState, appProps, app) => hasWebGPU(app.ownerWindow),
});
