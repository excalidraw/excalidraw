import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { Excalidraw, MainMenu } from "@excalidraw/excalidraw";
import { cleanAppStateForExport } from "@excalidraw/excalidraw/appState";
import {
  restoreAppState,
  restoreElements,
} from "@excalidraw/excalidraw/data/restore";

import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types";

import { mountCanvasSync } from "./client.mjs";
import "./toolbar.css";

const uiOptions = { canvasActions: { loadScene: false } };
const blockFileDrop = (event: React.DragEvent) => {
  if (event.dataTransfer.types.includes("Files")) {
    event.preventDefault();
    event.stopPropagation();
  }
};

// Restore and sanitize only the SDK's supported persisted settings.
const documentSettings = (data: unknown) => {
  const state = data && typeof data === "object" ? data : {};
  return cleanAppStateForExport(
    restoreAppState(state as Parameters<typeof restoreAppState>[0], null),
  );
};

type Change = NonNullable<ExcalidrawProps["onChange"]>;

const LocalEditor = () => {
  const toolbar = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const signature = useRef<string | undefined>(undefined);
  const activeGeneration = useRef(0);
  const change = useRef<(() => void) | undefined>(undefined);
  const resolveLoad = useRef<(() => void) | undefined>(undefined);
  const diskSettings = useRef<Record<string, unknown>>({});
  const [scene, setScene] = useState<{
    generation: number;
    initialData?: ExcalidrawInitialDataState;
  }>({ generation: 0 });

  const setApi = useCallback((next: ExcalidrawImperativeAPI | null) => {
    api.current = next;
  }, []);

  const onChange = useCallback<Change>(
    (elements, state, files) => {
      if (scene.generation !== activeGeneration.current) return;
      const next = JSON.stringify([
        cleanAppStateForExport(state),
        elements.map((element) => [
          element.id,
          element.version,
          element.versionNonce,
          element.isDeleted,
        ]),
        Object.values(files).map((file) => [
          file.id,
          file.created,
          file.version,
        ]),
      ]);
      const first = signature.current === undefined;
      if (!first && next !== signature.current) {
        change.current?.();
      }
      signature.current = next;
      if (first) {
        resolveLoad.current?.();
        resolveLoad.current = undefined;
      }
    },
    [scene.generation],
  );

  useEffect(() => {
    const controls = toolbar.current;
    const canvas = editor.current;
    if (!controls || !canvas) {
      return;
    }
    const connection = mountCanvasSync(
      controls,
      {
        subscribe(callback) {
          change.current = callback;
          return () => {
            change.current = undefined;
          };
        },
        interacting() {
          const state = api.current?.getAppState();
          return (
            !state ||
            signature.current === undefined ||
            state.isLoading ||
            state.editingTextElement ||
            state.multiElement ||
            state.newElement ||
            state.isResizing ||
            state.isRotating ||
            state.openDialog
          );
        },
        lock() {
          canvas.inert = true;
          return () => {
            canvas.inert = false;
          };
        },
        serialize() {
          const instance = api.current;
          if (!instance) {
            throw new Error("The editor is not ready.");
          }
          const allFiles = instance.getFiles();
          const files: BinaryFiles = {};
          const elements = instance.getSceneElements().map((element) => {
            if (element.type !== "image" || !element.fileId) {
              return element;
            }
            const file = allFiles[element.fileId];
            if (!file?.dataURL.startsWith("data:image/")) {
              throw new Error(
                "Wait for all local images to load before saving.",
              );
            }
            files[element.fileId] = file;
            return { ...element, status: "saved" };
          });
          const data = {
            type: "excalidraw",
            version: 2,
            source: location.origin,
            elements,
            appState: {
              ...diskSettings.current,
              ...cleanAppStateForExport(instance.getAppState()),
            },
            files,
          };
          return JSON.stringify(data, null, 2) + "\n";
        },
        async apply(text) {
          const data = JSON.parse(text.replace(/^\uFEFF/, ""));
          if (
            data?.type !== "excalidraw" ||
            data.version !== 2 ||
            !Array.isArray(data.elements) ||
            !data.appState ||
            typeof data.appState !== "object" ||
            Array.isArray(data.appState) ||
            !data.files ||
            typeof data.files !== "object" ||
            Array.isArray(data.files)
          ) {
            throw new Error(
              "Select an Excalidraw version 2 canvas with embedded files.",
            );
          }
          const files: BinaryFiles = {};
          const elements = restoreElements(data.elements, null, {
            repairBindings: true,
          }).map((element) => {
            if (element.type !== "image" || !element.fileId) {
              return element;
            }
            const file = data.files[element.fileId];
            if (
              typeof file?.dataURL !== "string" ||
              !file.dataURL.startsWith("data:image/") ||
              file.id !== element.fileId
            ) {
              throw new Error(
                "Disk canvas has an image without embedded local image data.",
              );
            }
            files[element.fileId] = file;
            return { ...element, status: "saved" as const };
          });
          const state = api.current?.getAppState();
          const settings = documentSettings(data.appState);
          diskSettings.current = settings;
          // Replace the editor so stale history and binary image caches cannot cross revisions.
          // onChange signals that the replacement scene is initialized, not a guessed timeout.
          await new Promise<void>((resolve) => {
            signature.current = undefined;
            resolveLoad.current = resolve;
            const generation = ++activeGeneration.current;
            setScene({
              generation,
              initialData: {
                elements,
                files,
                appState: {
                  ...settings,
                  ...(state && {
                    scrollX: state.scrollX,
                    scrollY: state.scrollY,
                    zoom: state.zoom,
                  }),
                },
              },
            });
          });
        },
      },
      ".excalidraw",
    );
    return () => {
      connection.dispose();
      resolveLoad.current?.();
      resolveLoad.current = undefined;
    };
  }, []);

  return (
    <div className="workspace-local-files">
      <div ref={toolbar} aria-label="Local file sync" />
      <div
        ref={editor}
        className="workspace-editor"
        onDropCapture={blockFileDrop}
      >
        <Excalidraw
          key={scene.generation}
          initialData={scene.initialData}
          UIOptions={uiOptions}
          onExcalidrawAPI={setApi}
          onChange={onChange}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SaveToActiveFile />
            <MainMenu.DefaultItems.Export />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
        </Excalidraw>
      </div>
    </div>
  );
};

createRoot(document.getElementById("root")!).render(<LocalEditor />);
