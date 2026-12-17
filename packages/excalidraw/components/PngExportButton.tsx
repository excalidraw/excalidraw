import React, {
  useContext,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { resolvablePromise, type ResolvablePromise } from "@excalidraw/common";

import { useUIAppState } from "../context/ui-appState";
import { t } from "../i18n";

import { useApp } from "./App.context";
import { FilledButton } from "./FilledButton";
import { ProgressRing, ProgressRingGraphic } from "./ProgressRing";
import { ExportPrompt } from "./ExportPrompt";
import { downloadIcon } from "./icons";
import Trans from "./Trans";
import { Region } from "./regions/Region";

import "./PngExportButton.scss";

import type { PngExportControls } from "../data";

type Phase =
  | "idle"
  | "choosing"
  | "encoding"
  | "finishing"
  | "quick-success"
  | "success";

const isSuccess = (phase: Phase) =>
  phase === "success" || phase === "quick-success";

type PngJob = {
  controller: AbortController;
  committing?: boolean;
  fileName?: string | null;
  pendingStop?: ResolvablePromise<undefined>;
};

/** Null fraction: the browser's own encoder, which reports no progress. */
type Progress = {
  startedAt: number;
  fraction: number | null;
  /** Shared by the dialog and toolbar buttons, so it carries over. */
  percent: number;
};

type StartExport = (
  run: (controls: PngExportControls) => Promise<boolean>,
) => void;

const PngExportContext = React.createContext<{
  phase: Phase;
  canRunInBackground: boolean;
  start: StartExport;
  cancel: (trigger: HTMLButtonElement) => void;
  progress: React.RefObject<Progress>;
}>(null!);
export const usePngExport = () => useContext(PngExportContext);

const usePngPhase = () => {
  const { ownerWindow } = useApp();
  const [phase, setPhase] = useState<Phase>("idle");
  useEffect(() => {
    if (isSuccess(phase)) {
      const timer = ownerWindow.setTimeout(
        () => setPhase("idle"),
        phase === "quick-success" ? 830 : 1050,
      );
      return () => ownerWindow.clearTimeout(timer);
    }
  }, [ownerWindow, phase]);
  return [phase, setPhase] as const;
};

const usePercent = (phase: Phase, progress: React.RefObject<Progress>) => {
  const { ownerWindow } = useApp();
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (phase === "encoding") {
      const sample = () => {
        const { startedAt, fraction, percent } = progress.current;
        const done = fraction ?? 1 - Math.exp((startedAt - Date.now()) / 1500);
        // The last stretch is left for the write. Real progress can start
        // below the simulated one, so hold until it catches up.
        progress.current.percent = Math.max(percent, Math.round(done * 90));
        update();
      };
      sample();
      const timer = ownerWindow.setInterval(sample, 80);
      return () => ownerWindow.clearInterval(timer);
    }
  }, [ownerWindow, phase, progress]);
  return phase === "encoding"
    ? progress.current.percent
    : phase === "finishing"
    ? 90
    : isSuccess(phase)
    ? 100
    : 0;
};

export const PngExportProvider = ({
  dialogOpen,
  children,
}: {
  dialogOpen: boolean;
  children: React.ReactNode;
}) => {
  const { ownerWindow } = useApp();
  const progress = useRef<Progress>({
    startedAt: 0,
    fraction: null,
    percent: 0,
  });
  const current = useRef<PngJob | null>(null);
  const [phase, setPhase] = usePngPhase();
  const [backgroundReady, setBackgroundReady] = useState(false);

  const [stopPrompt, setStopPrompt] = useState<{
    fileName: string;
    trigger: HTMLButtonElement;
  } | null>(null);

  useEffect(
    () => () => {
      const job = current.current;
      // Only a regular download is safe to abandon. An open picker can
      // still return a truncated file after the editor unmounts.
      if (job?.fileName === null) {
        job.controller.abort();
      } else {
        job?.pendingStop?.resolve();
      }
      current.current = null;
    },
    [],
  );
  const start: StartExport = async (run) => {
    if (current.current || phase !== "idle") {
      return;
    }
    const controller = new ownerWindow.AbortController();
    const job: PngJob = { controller };
    current.current = job;
    progress.current = { startedAt: 0, fraction: null, percent: 0 };
    setPhase("choosing");
    setBackgroundReady(false);
    let progressTimer: number | undefined;
    const backgroundTimers: number[] = [];
    const checkBackgroundAt = (
      delay: number,
      shouldShow: (fraction: number | null) => boolean,
    ) => {
      backgroundTimers.push(
        ownerWindow.setTimeout(() => {
          if (
            current.current === job &&
            shouldShow(progress.current.fraction)
          ) {
            setBackgroundReady(true);
          }
        }, delay),
      );
    };
    let progressPhase: Phase = "choosing";
    const showProgress = (next: Phase) => {
      progressPhase = next;
      if (progressTimer === undefined) {
        setPhase(next);
      }
    };
    let saved = false;
    try {
      saved = await run({
        ownerWindow,
        signal: controller.signal,
        onProgress: (fraction) => {
          if (current.current !== job || controller.signal.aborted) {
            return;
          }
          if (fraction === null) {
            progress.current.startedAt = Date.now();
          }
          progress.current.fraction = fraction;
          showProgress("encoding");
        },
        onFileSelected: (name) => {
          job.fileName = name;
          // Use encoded rows to show the button early on slow exports and
          // avoid flashing it near completion. Native reports no row progress.
          checkBackgroundAt(
            1000,
            (fraction) => fraction !== null && fraction < 0.2,
          );
          checkBackgroundAt(
            3000,
            (fraction) => fraction === null || fraction <= 0.66,
          );
          checkBackgroundAt(5000, () => true);
          // Quick saves skip the progress ring and go straight to success.
          if (name) {
            progressTimer = ownerWindow.setTimeout(() => {
              progressTimer = undefined;
              if (current.current === job) {
                setPhase(progressPhase);
              }
            }, 200);
          }
        },
        onCommit: async () => {
          if (job.pendingStop) {
            await job.pendingStop;
          }
          if (current.current === job && !controller.signal.aborted) {
            job.committing = true;
            showProgress("finishing");
          }
        },
      });
    } finally {
      ownerWindow.clearTimeout(progressTimer);
      backgroundTimers.forEach((timer) => ownerWindow.clearTimeout(timer));
      if (current.current === job) {
        current.current = null;
        setStopPrompt(null);
        const successPhase =
          progressTimer === undefined ? "success" : "quick-success";
        setPhase(saved && !controller.signal.aborted ? successPhase : "idle");
      }
    }
  };

  const cancel = (trigger: HTMLButtonElement) => {
    const job = current.current;
    if (!job || job.committing || job.pendingStop) {
      return;
    }
    if (job.fileName) {
      job.pendingStop = resolvablePromise<undefined>();
      setStopPrompt({ fileName: job.fileName, trigger });
    } else {
      // A regular download has no destination on disk yet.
      job.controller.abort();
      current.current = null;
      setPhase("idle");
    }
  };

  const resolveStop = (shouldStop: boolean) => {
    const job = current.current;
    if (!job?.pendingStop) {
      return;
    }
    if (shouldStop) {
      job.controller.abort();
      // Keep another save from racing cleanup of the selected file.
      setPhase("choosing");
    } else {
      stopPrompt?.trigger.focus({ preventScroll: true });
    }
    job.pendingStop.resolve();
    job.pendingStop = undefined;
    setStopPrompt(null);
  };

  const canRunInBackground =
    backgroundReady && (phase === "encoding" || phase === "finishing");

  return (
    <PngExportContext.Provider
      value={{ phase, canRunInBackground, start, cancel, progress }}
    >
      {children}
      <PngSaveIndicator />
      {!dialogOpen && phase !== "idle" && phase !== "choosing" && (
        <Region area="top-right">
          <Region.Item order={-10}>
            <PngExportButton />
          </Region.Item>
        </Region>
      )}
      {stopPrompt && (
        <ExportPrompt
          warning
          title={t("imageExportDialog.stopPng.title")}
          onClose={() => resolveStop(false)}
          actions={
            <>
              <FilledButton
                autoFocus
                variant="outlined"
                color="muted"
                onClick={() => resolveStop(false)}
              >
                {t("imageExportDialog.stopPng.keep")}
              </FilledButton>
              <FilledButton color="danger" onClick={() => resolveStop(true)}>
                {t("imageExportDialog.stopPng.stop")}
              </FilledButton>
            </>
          }
        >
          <Trans
            i18nKey="imageExportDialog.stopPng.message"
            fileName={
              <strong>
                <bdi>{stopPrompt.fileName}</bdi>
              </strong>
            }
          />
        </ExportPrompt>
      )}
    </PngExportContext.Provider>
  );
};

// Ctrl+S can run while a separate export is in the background. Keep their
// progress and stop actions independent, even when both target the same PNG.
const PngSaveIndicator = () => {
  const { ownerWindow, onPngSaveEmitter } = useApp();
  const { fileHandle } = useUIAppState();
  const progress = useRef<Progress>({
    startedAt: 0,
    fraction: null,
    percent: 0,
  });
  const [phase, setPhase] = usePngPhase();
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let active = false;
    const reset = () => {
      ownerWindow.clearTimeout(timer);
      cancel.current = null;
      active = false;
      setPhase("idle");
    };
    const unsubscribe = onPngSaveEmitter.on((event) => {
      if (event.type === "start") {
        reset();
        if (event.fileHandle !== fileHandle) {
          return;
        }
        active = true;
        cancel.current = () => {
          event.cancel();
          reset();
        };
        progress.current = {
          startedAt: Date.now(),
          fraction: null,
          percent: 0,
        };
        // Fast saves already have the saved-file toast.
        timer = ownerWindow.setTimeout(() => {
          timer = undefined;
          setPhase(cancel.current ? "encoding" : "finishing");
        }, 300);
      } else if (active) {
        if (event.type === "progress") {
          progress.current.fraction = event.fraction;
        } else if (event.type === "write") {
          cancel.current = null;
          if (timer === undefined) {
            setPhase("finishing");
          }
        } else if (event.saved && timer === undefined) {
          active = false;
          setPhase("success");
        } else {
          reset();
        }
      }
    });
    return () => {
      unsubscribe();
      reset();
    };
  }, [fileHandle, onPngSaveEmitter, ownerWindow, setPhase]);

  return phase !== "idle" ? (
    <Region area="top-right">
      <Region.Item order={-11}>
        <PngButton
          phase={phase}
          progress={progress}
          cancel={() => cancel.current?.()}
          saving
        />
      </Region.Item>
    </Region>
  ) : null;
};

export const PngExportButton = ({ onExport }: { onExport?: () => void }) => {
  return <PngButton {...usePngExport()} onExport={onExport} />;
};

/** Keeps a running export visible while another file type is picked. */
export const PngExportBar = () => {
  const { phase, progress } = usePngExport();
  const percent = usePercent(phase, progress);
  return phase === "encoding" || phase === "finishing" ? (
    <span className="exc-png-export-bar" aria-hidden>
      <span style={{ width: `${percent}%` }} />
    </span>
  ) : null;
};

const PngButton = ({
  phase,
  progress,
  cancel,
  onExport,
  saving,
}: {
  phase: Phase;
  progress: React.RefObject<Progress>;
  cancel: (trigger: HTMLButtonElement) => void;
  onExport?: () => void;
  saving?: boolean;
}) => {
  const { ownerDocument } = useApp();
  const button = useRef<HTMLButtonElement>(null);
  const percent = usePercent(phase, progress);
  const pending = phase === "encoding";
  const success = isSuccess(phase);
  const compact = !onExport;
  useLayoutEffect(() => {
    const node = button.current;
    if (!pending || !node) {
      return;
    }
    // The disabled button can lose focus while a native picker is open.
    if (ownerDocument.activeElement === ownerDocument.body) {
      node.focus({ preventScroll: true });
    }

    // The picker can leave :hover on the original PNG click. Wait for a
    // fresh pointer movement over the button before showing Stop on hover.
    node.setAttribute("data-ignore-hover", "");
    const allowHover = () => node.removeAttribute("data-ignore-hover");
    node.addEventListener("pointermove", allowHover, { once: true });
    return () => {
      node.removeEventListener("pointermove", allowHover);
      allowHover();
    };
  }, [compact, pending, ownerDocument]);
  const successLabel = saving
    ? t("toast.fileSaved")
    : t("imageExportDialog.pngExported");
  const label = saving
    ? phase === "finishing"
      ? t("progressDialog.title")
      : t("imageExportDialog.savePng")
    : phase === "finishing"
    ? t("imageExportDialog.finishingPng")
    : t("imageExportDialog.title.exportToPng");
  const cancelLabel = saving
    ? t("imageExportDialog.cancelPngSave")
    : t("imageExportDialog.cancelPng");
  const estimated = progress.current.fraction === null;

  if (compact) {
    return (
      <ProgressRing
        icon={downloadIcon}
        progress={percent / 100}
        estimated={estimated}
        label={label}
        successLabel={successLabel}
        cancelLabel={cancelLabel}
        onCancel={pending ? cancel : undefined}
      />
    );
  }

  return (
    <>
      <FilledButton
        ref={button}
        className={`exc-png-export-button exc-progress-ring exc-progress-ring--${
          pending ? "active" : phase
        }`}
        label={pending ? cancelLabel : success ? successLabel : label}
        disabled={phase !== "idle" && !pending}
        onClick={pending ? () => cancel(button.current!) : onExport}
      >
        <span className="exc-png-export-button__label" aria-hidden>
          <span className="exc-button__icon">{downloadIcon}</span>
          {t("imageExportDialog.button.download", { type: "PNG" })}
        </span>
        <ProgressRingGraphic
          percent={percent}
          quickSuccess={phase === "quick-success"}
        />
      </FilledButton>
      {pending && (
        <span
          className="exc-visually-hidden"
          role="progressbar"
          aria-label={label}
          aria-valuenow={estimated ? undefined : percent}
        />
      )}
      <span className="exc-visually-hidden" role="status">
        {success && successLabel}
      </span>
    </>
  );
};
