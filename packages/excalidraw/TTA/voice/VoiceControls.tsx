import clsx from "clsx";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { AI_SIDEBAR_TAB, DEFAULT_SIDEBAR, isDevEnv } from "@excalidraw/common";

import {
  CloseIcon,
  SendIcon,
  microphoneIcon,
  microphoneMutedIcon,
} from "../../components/icons";
import { useUIAppState } from "../../context/ui-appState";
import { useI18n } from "../../i18n";
import { IconButton, useCopy, useTTAState } from "../ui/common";

import { getVoiceLogReference } from "./voiceLog";

import "./voice.scss";

import type { TTAController } from "../core/controller";
import type {
  TTAVoiceError,
  TTAVoiceLogDecision,
  TTAVoiceLogEntry,
  TTAVoiceLogOutcome,
} from "./types";
import type { TTAVoiceController } from "./voiceController";

const STATUS_MIN_DWELL_MS = 700;
/** how long the canvas indicator says why voice mode stopped (the
 * `is-failed` fade in voice.scss lasts as long) */
const FAILURE_NOTICE_MS = 4000;

/**
 * Stabilizes status copy so transient transitions don't cause jarring text
 * flicker. Urgent transitions (goodbye, mute, connecting, generating) update
 * immediately; other changes respect a minimum dwell time.
 */
const useStabilizedLabel = (
  target: string,
  immediate: boolean,
  ownerWindow: Window,
) => {
  const [displayed, setDisplayed] = useState(target);
  const lastChangedAtRef = useRef(Date.now());
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const win = ownerWindow;
    win.clearTimeout(timerRef.current);
    timerRef.current = undefined;

    if (target === displayed) {
      return;
    }

    const elapsed = Date.now() - lastChangedAtRef.current;
    if (immediate || elapsed >= STATUS_MIN_DWELL_MS) {
      lastChangedAtRef.current = Date.now();
      setDisplayed(target);
      return;
    }

    timerRef.current = win.setTimeout(() => {
      timerRef.current = undefined;
      lastChangedAtRef.current = Date.now();
      setDisplayed(target);
    }, STATUS_MIN_DWELL_MS - elapsed);

    return () => {
      win.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    };
  }, [target, immediate, displayed, ownerWindow]);

  return displayed;
};

export const WaveformIcon = ({ className }: { className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className={clsx(
      "icon icon-tabler icons-tabler-outline icon-tabler-waveform tta-waveform",
      className,
    )}
  >
    <path stroke="none" d="M0 0h24v24H0z" fill="none" />
    <path className="tta-waveform__bar tta-waveform__bar--1" d="M4 10.5v3" />
    <path className="tta-waveform__bar tta-waveform__bar--2" d="M8 7v10" />
    <path className="tta-waveform__bar tta-waveform__bar--3" d="M12 8v8" />
    <path className="tta-waveform__bar tta-waveform__bar--4" d="M16 4v16" />
    <path className="tta-waveform__bar tta-waveform__bar--5" d="M20 10v4" />
  </svg>
);

export const useTTAVoiceState = (voice: TTAVoiceController) =>
  useSyncExternalStore(voice.subscribe, voice.getSnapshot);

/**
 * Keeps `--tta-voice-level` (the mic level, 0..1) current on the element the
 * returned ref is put on. The level changes ten times a second, so it goes
 * straight to the DOM instead of through a render.
 */
const useVoiceLevel = <T extends HTMLElement>(voice: TTAVoiceController) => {
  const ref = useRef<T>(null);
  useEffect(
    () =>
      voice.subscribeLevel((level) => {
        ref.current?.style.setProperty("--tta-voice-level", level.toFixed(2));
      }),
    [voice],
  );
  return ref;
};

const useVoiceErrorText = () => {
  const { t } = useI18n();
  return (error: TTAVoiceError) => {
    switch (error.code) {
      case "mic_denied":
        return t("tta.voice.errors.micDenied");
      case "mic_unavailable":
        return t("tta.voice.errors.micUnavailable");
      case "mic_lost":
        return t("tta.voice.errors.micLost");
      case "connection":
        return t("tta.voice.errors.connection");
      case "gatekeeper":
        return t("tta.voice.errors.gatekeeper");
      case "send_failed":
        return t("tta.voice.errors.sendFailed");
    }
  };
};

/** the error in a few words, for status lines */
const useVoiceErrorStatus = () => {
  const { t } = useI18n();
  return (error: TTAVoiceError) => {
    switch (error.code) {
      case "mic_denied":
        return t("tta.voice.errorStatus.micDenied");
      case "mic_unavailable":
        return t("tta.voice.errorStatus.micUnavailable");
      case "mic_lost":
        return t("tta.voice.errorStatus.micLost");
      case "connection":
        return t("tta.voice.errorStatus.connection");
      case "gatekeeper":
        return t("tta.voice.errorStatus.gatekeeper");
      case "send_failed":
        return t("tta.voice.errorStatus.sendFailed");
    }
  };
};

const GOODBYES = [
  "tta.voice.goodbye.1",
  "tta.voice.goodbye.2",
  "tta.voice.goodbye.3",
  "tta.voice.goodbye.4",
  "tta.voice.goodbye.5",
  "tta.voice.goodbye.6",
  "tta.voice.goodbye.7",
] as const;

export const VoiceToggleButton = ({
  voice,
  disabled,
}: {
  voice: TTAVoiceController;
  disabled?: boolean;
}) => {
  const { t } = useI18n();
  const state = useTTAVoiceState(voice);
  const active = state.status !== "off" && state.status !== "error";
  const isTalking =
    active && !state.muted && (state.speaking || Boolean(state.interim));

  return (
    <IconButton
      icon={
        active && state.muted ? (
          microphoneMutedIcon
        ) : (
          <WaveformIcon
            className={clsx({
              "is-idle": active && !isTalking,
              "is-talking": isTalking,
            })}
          />
        )
      }
      label={active ? t("tta.voice.stopMode") : t("tta.voice.startMode")}
      active={active}
      disabled={disabled}
      className={clsx("tta-voice-toggle", {
        "is-live": active && !state.muted,
        "is-talking": isTalking,
      })}
      onClick={voice.toggle}
    />
  );
};

export const VoiceOverlay = ({
  voice,
  tta,
}: {
  voice: TTAVoiceController;
  tta: TTAController;
}) => {
  const { t } = useI18n();
  const state = useTTAVoiceState(voice);
  const ttaState = useTTAState(tta);
  const levelRef = useVoiceLevel<HTMLDivElement>(voice);
  const getErrorStatus = useVoiceErrorStatus();

  // voice mode stopped over an error: say so for a moment, like the goodbye
  // (the sidebar, which has the details, may well be closed)
  const failure = state.status === "error" ? state.error : null;
  const [dismissedFailure, setDismissedFailure] =
    useState<TTAVoiceError | null>(null);
  useEffect(() => {
    if (!failure) {
      return;
    }
    const win = tta.ownerWindow;
    const timer = win.setTimeout(
      () => setDismissedFailure(failure),
      FAILURE_NOTICE_MS,
    );
    return () => win.clearTimeout(timer);
  }, [failure, tta.ownerWindow]);
  const isFailed = failure !== null && failure !== dismissedFailure;

  const isGoodbye = state.status === "off" && state.goodbye !== null;
  const isActive = state.status !== "off" && state.status !== "error";
  const isGenerating = isActive && Boolean(ttaState.generation);

  const isTalking =
    isActive && !state.muted && (state.speaking || Boolean(state.interim));
  const isIdle = isActive && !state.muted && !isTalking;

  // Omit transient "evaluating" ("Checking…") here so status doesn't flicker on
  // every short pause; only surface meaningful, stable user-facing states.
  const rawStatusText = isGoodbye
    ? t(GOODBYES[state.goodbye! % GOODBYES.length])
    : isFailed
    ? getErrorStatus(failure!)
    : state.status === "connecting" && !isTalking
    ? t("tta.voice.connecting")
    : state.reconnecting
    ? t("tta.voice.reconnecting")
    : state.muted
    ? t("tta.voice.muted")
    : state.error
    ? // still on, but something went wrong with the last thing said
      getErrorStatus(state.error)
    : isGenerating
    ? state.queuedForNextTurn
      ? t("tta.voice.queued")
      : t("tta.voice.generating")
    : t("tta.voice.listening");

  const statusText = useStabilizedLabel(
    rawStatusText,
    isGoodbye ||
      isFailed ||
      Boolean(state.error) ||
      state.muted ||
      isGenerating ||
      state.reconnecting ||
      state.status === "connecting",
    tta.ownerWindow,
  );

  if (!isActive && !isGoodbye && !isFailed) {
    return null;
  }

  return (
    <div
      ref={levelRef}
      className={clsx("tta-voice-overlay", {
        "is-idle": isIdle,
        "is-talking": isTalking,
        "is-generating": isGenerating,
        "is-muted": isActive && state.muted,
        "is-goodbye": isGoodbye,
        "is-failed": isFailed,
      })}
    >
      <button
        type="button"
        className="tta-voice-overlay__trigger"
        disabled={isGoodbye || isFailed}
        aria-label={t("tta.voice.stopMode")}
        title={t("tta.voice.stopMode")}
        onClick={() => voice.stop()}
      >
        {isGenerating && (
          <svg
            className="tta-voice-overlay__spinner"
            viewBox="0 0 64 64"
            aria-hidden="true"
            focusable="false"
          >
            <circle
              className="tta-voice-overlay__spinner-track"
              cx="32"
              cy="32"
              r="26"
            />
            <circle
              className="tta-voice-overlay__spinner-arc"
              cx="32"
              cy="32"
              r="26"
            />
            <circle
              className="tta-voice-overlay__spinner-arc-trail"
              cx="32"
              cy="32"
              r="26"
            />
          </svg>
        )}
        <WaveformIcon
          className={clsx("tta-voice-overlay__icon", {
            "is-idle": isIdle,
            "is-talking": isTalking,
            "is-muted": isActive && state.muted,
            "is-goodbye": isGoodbye || isFailed,
          })}
        />
      </button>
      <div className="tta-voice-overlay__status" role="status">
        {statusText}
      </div>
    </div>
  );
};

export const VoiceStagingBar = ({ voice }: { voice: TTAVoiceController }) => {
  const { t } = useI18n();
  const state = useTTAVoiceState(voice);
  const levelRef = useVoiceLevel<HTMLDivElement>(voice);
  const getErrorText = useVoiceErrorText();

  const hasText = Boolean(state.buffer || state.interim);
  const isTalking = !state.muted && (state.speaking || Boolean(state.interim));

  const rawLabel =
    state.status === "connecting" && !isTalking
      ? t("tta.voice.connecting")
      : state.status === "error"
      ? t("tta.voice.error")
      : state.reconnecting
      ? t("tta.voice.reconnecting")
      : state.muted
      ? t("tta.voice.muted")
      : state.status === "committing"
      ? t("tta.voice.sending")
      : state.queuedForNextTurn
      ? t("tta.voice.queued")
      : t("tta.voice.listening");

  const statusLabel = useStabilizedLabel(
    rawLabel,
    state.status === "error" ||
      state.muted ||
      state.reconnecting ||
      state.status === "connecting",
    voice.ownerWindow,
  );

  if (state.status === "off") {
    return null;
  }

  return (
    <div
      ref={levelRef}
      className={clsx("tta-voice-bar", {
        "is-speaking": isTalking,
        "is-committing": state.status === "committing",
        "is-error": state.status === "error",
        "is-muted": state.muted,
      })}
    >
      <div className="tta-voice-bar__head">
        <span className="tta-voice-bar__dot" aria-hidden />
        {/* the status is announced; the transcript below isn't (it changes
            with every word) */}
        <span className="tta-voice-bar__status" role="status">
          {statusLabel}
        </span>
        {isDevEnv() && state.lastDecision && (
          <span className="tta-voice-bar__badge">
            {state.lastDecision.action}{" "}
            {Math.round(state.lastDecision.confidence * 100)}%
            {state.lastDecision.latencyMs
              ? ` · ${state.lastDecision.latencyMs}ms`
              : ""}
          </span>
        )}
        <div className="tta-voice-bar__actions">
          {hasText && (
            <>
              <button
                type="button"
                className="tta-voice-bar__btn is-primary"
                title={t("tta.voice.sendNow")}
                onClick={() => void voice.sendNow()}
              >
                {SendIcon}
                <span>{t("tta.voice.sendNow")}</span>
              </button>
              <button
                type="button"
                className="tta-voice-bar__btn"
                title={t("tta.voice.clear")}
                onClick={voice.clearBuffer}
              >
                {t("tta.voice.clear")}
              </button>
            </>
          )}
          {state.status !== "error" && (
            <button
              type="button"
              className="tta-voice-bar__icon"
              aria-label={
                state.muted ? t("tta.voice.unmute") : t("tta.voice.mute")
              }
              title={state.muted ? t("tta.voice.unmute") : t("tta.voice.mute")}
              onClick={voice.toggleMute}
            >
              {state.muted ? microphoneMutedIcon : microphoneIcon}
            </button>
          )}
          <button
            type="button"
            className="tta-voice-bar__icon"
            aria-label={t("tta.voice.stopMode")}
            title={t("tta.voice.stopMode")}
            onClick={() => voice.stop()}
          >
            {CloseIcon}
          </button>
        </div>
      </div>

      {state.error && (
        <div className="tta-voice-bar__error" role="alert">
          {getErrorText(state.error)}
          {isDevEnv() && state.error.detail ? ` (${state.error.detail})` : ""}
        </div>
      )}

      {hasText && (
        <div className="tta-voice-bar__transcript">
          {state.buffer && <span>{state.buffer}</span>}
          {state.interim && (
            <span className="tta-voice-bar__interim">
              {state.buffer ? " " : ""}
              {state.interim}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

// -----------------------------------------------------------------------------
// development log

const LOG_OUTCOMES: Record<
  TTAVoiceLogOutcome,
  { text: string; tone?: "pending" | "sent" | "failed" }
> = {
  evaluating: { text: "evaluating…", tone: "pending" },
  waiting: { text: "waiting", tone: "pending" },
  queued: { text: "queued (generating)", tone: "pending" },
  committing: { text: "sending…", tone: "pending" },
  superseded: { text: "superseded (more speech)", tone: "pending" },
  interrupted: { text: "interrupted, awaiting the rest", tone: "pending" },
  gatekeeper_error: { text: "gatekeeper error", tone: "failed" },
  send_failed: { text: "send failed", tone: "failed" },
  dispatched: { text: "dispatched", tone: "sent" },
  replaced: { text: "interrupted + replaced", tone: "sent" },
  manual_dispatch: { text: "sent by hand", tone: "sent" },
  ignored: { text: "ignored" },
  stopped: { text: "stopped the generation" },
  undo: { text: "undo" },
  ended: { text: "ended the session" },
  expired: { text: "expired" },
  cleared: { text: "cleared" },
};

const formatLogDecision = ({
  action,
  confidence,
  readiness,
}: TTAVoiceLogDecision) =>
  `${action} ${Math.round(confidence * 100)}%${
    typeof readiness === "number" ? ` r${readiness.toFixed(2)}` : ""
  }`;

/** `wait 85% ×2, ignore 40%`: decisions as they came, repeats counted */
const formatEarlierDecisions = (decisions: readonly TTAVoiceLogDecision[]) => {
  const runs: { text: string; count: number }[] = [];
  for (const decision of decisions) {
    const text = formatLogDecision(decision);
    const last = runs[runs.length - 1];
    if (last?.text === text) {
      last.count++;
    } else {
      runs.push({ text, count: 1 });
    }
  }
  return runs
    .map(({ text, count }) => (count > 1 ? `${text} ×${count}` : text))
    .join(", ");
};

const VoiceLogEntry = ({ entry }: { entry: TTAVoiceLogEntry }) => {
  const [copied, copy] = useCopy();
  const outcome = LOG_OUTCOMES[entry.outcome];
  const what = `${outcome.text}${entry.turn ? ` → t${entry.turn}` : ""}${
    entry.detail ? ` (${entry.detail})` : ""
  }`;
  const reference = getVoiceLogReference(entry);
  const latencyMs = entry.decision?.latencyMs;
  const details = [
    entry.decision ? formatLogDecision(entry.decision) : "",
    typeof latencyMs === "number" ? `${Math.round(latencyMs)}ms` : "",
    entry.earlier.length
      ? `after ${formatEarlierDecisions(entry.earlier)}`
      : "",
  ]
    .filter(Boolean)
    .map((detail) => ` · ${detail}`)
    .join("");
  return (
    <button
      type="button"
      className={clsx(
        "tta-voice-log__entry",
        outcome.tone && `is-${outcome.tone}`,
      )}
      title={`${what}${details}\n${entry.text}\n\nClick to copy as ${reference}`}
      onClick={() => copy(`${reference}: ${entry.text}`)}
    >
      <span className="tta-voice-log__meta">
        <b>{entry.slug}</b>{" "}
        {copied
          ? "copied"
          : new Date(entry.at).toLocaleTimeString(undefined, { hour12: false })}
        {" · "}
        <span className="tta-voice-log__outcome">{what}</span>
        {details}
      </span>
      <span className="tta-voice-log__text">{entry.text}</span>
    </button>
  );
};

/**
 * Development only: what became of each utterance said in the open chat (the
 * gatekeeper's decisions flash by too fast to read), at the top left of the
 * canvas while voice mode is on, and after it while the chat is open in the
 * sidebar. Out of the flow and click-through outside its own box; the toggle
 * folds it down to itself.
 */
export const VoiceLogOverlay = ({
  voice,
  tta,
}: {
  voice: TTAVoiceController;
  tta: TTAController;
}) => {
  const isOn = useSyncExternalStore(
    voice.subscribe,
    () => voice.getSnapshot().status !== "off",
  );
  const { activeChatId, view } = useTTAState(tta);
  const { openSidebar } = useUIAppState();
  const isChatOpen =
    openSidebar?.name === DEFAULT_SIDEBAR.name &&
    openSidebar.tab === AI_SIDEBAR_TAB &&
    view === "chat";
  const allEntries = useSyncExternalStore(voice.subscribeLog, voice.getLog);
  // a new chat (none yet) shows what was said before its first prompt
  const log = useMemo(
    () => allEntries.filter((entry) => entry.chatId === activeChatId),
    [allEntries, activeChatId],
  );
  const [isOpen, setOpen] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  // the newest entry stays in view, unless the user scrolled up to read
  const stickRef = useRef(true);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stickRef.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [log, isOpen, isOn]);

  if (!isOn && !(isChatOpen && log.length)) {
    return null;
  }

  return (
    <div className="tta-voice-log">
      <button
        type="button"
        className="tta-voice-log__toggle"
        aria-expanded={isOpen}
        title={isOpen ? "Hide the voice log" : "Show the voice log"}
        onClick={() => {
          stickRef.current = true;
          setOpen(!isOpen);
        }}
      >
        {isOpen ? "▾" : "▸"} voice log{log.length ? ` (${log.length})` : ""}
      </button>
      {isOpen && (
        <div
          className="tta-voice-log__list"
          ref={listRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            stickRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 8;
          }}
        >
          {log.length ? (
            log.map((entry) => <VoiceLogEntry key={entry.slug} entry={entry} />)
          ) : (
            <div className="tta-voice-log__empty">nothing said yet</div>
          )}
        </div>
      )}
    </div>
  );
};
