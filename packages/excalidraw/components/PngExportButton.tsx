import React, {
  useContext,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { resolvablePromise, type ResolvablePromise } from "@excalidraw/common";

import { t } from "../i18n";

import { useApp } from "./App.context";
import { FilledButton } from "./FilledButton";
import { ExportPrompt } from "./ExportPrompt";
import { downloadIcon, stop } from "./icons";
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

const usePercent = () => {
  const { ownerWindow } = useApp();
  const { phase, progress } = usePngExport();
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
  const [phase, setPhase] = useState<Phase>("idle");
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
  useEffect(() => {
    if (isSuccess(phase)) {
      const timer = ownerWindow.setTimeout(
        () => setPhase("idle"),
        phase === "quick-success" ? 830 : 1050,
      );
      return () => ownerWindow.clearTimeout(timer);
    }
  }, [ownerWindow, phase]);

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

export const PngExportButton = ({ onExport }: { onExport?: () => void }) => {
  const { phase, cancel, progress } = usePngExport();
  const { ownerDocument } = useApp();
  const button = useRef<HTMLButtonElement>(null);
  const percent = usePercent();
  const pending = phase === "encoding";
  const success = isSuccess(phase);
  const compact = !onExport;
  useLayoutEffect(() => {
    // The disabled button can lose focus while a native picker is open.
    if (
      !compact &&
      pending &&
      ownerDocument.activeElement === ownerDocument.body
    ) {
      button.current?.focus({ preventScroll: true });
    }
  }, [compact, pending, ownerDocument]);
  const label = pending
    ? t("imageExportDialog.cancelPng")
    : phase === "finishing"
    ? t("imageExportDialog.finishingPng")
    : success
    ? t("imageExportDialog.pngExported")
    : t("imageExportDialog.title.exportToPng");

  return (
    <>
      <FilledButton
        ref={button}
        className={`${
          compact
            ? "PngExportButton--compact"
            : "ImageExportModal__settings__buttons__button"
        } PngExportButton PngExportButton--${phase}`}
        label={label}
        title={compact ? label : undefined}
        disabled={phase !== "idle" && !pending}
        onClick={pending ? () => cancel(button.current!) : onExport}
      >
        {compact && (
          <span
            className="PngExportButton__fill"
            style={{
              transform: `scaleX(${percent / 100})`,
            }}
            aria-hidden
          />
        )}
        <span className="PngExportButton__label" aria-hidden>
          <span className="ExcButton__icon">
            {downloadIcon}
            {compact && <span className="PngExportButton__stop">{stop}</span>}
          </span>
          {t("imageExportDialog.button.exportToPng")}
        </span>
        <svg
          className="PngExportButton__indicator"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          {!compact && phase !== "quick-success" && (
            <>
              <g className="PngExportButton__ring">
                <circle cx="12" cy="12" r="9" opacity=".25" />
                <circle
                  className="PngExportButton__arc"
                  cx="12"
                  cy="12"
                  r="9"
                  transform="rotate(-90 12 12)"
                  pathLength="100"
                  strokeDasharray="100"
                  strokeDashoffset={100 - percent}
                />
              </g>
              <rect
                className="PngExportButton__stop"
                x="8"
                y="8"
                width="8"
                height="8"
                rx="1.5"
                fill="currentColor"
                stroke="none"
              />
            </>
          )}
          <path
            className="PngExportButton__check"
            d="m5 12 4.5 4.5L19 7"
            pathLength="1"
            strokeDasharray="1"
          />
        </svg>
      </FilledButton>
      {pending && (
        <span
          className="visually-hidden"
          role="progressbar"
          aria-label={t("imageExportDialog.title.exportToPng")}
          aria-valuenow={
            progress.current.fraction === null ? undefined : percent
          }
        />
      )}
      <span className="visually-hidden" role="status">
        {success && t("imageExportDialog.pngExported")}
      </span>
    </>
  );
};
