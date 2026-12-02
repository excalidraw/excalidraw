import clsx from "clsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { isDevEnv } from "@excalidraw/common";

import {
  CloseIcon,
  SendIcon,
  microphoneIcon,
  microphoneMutedIcon,
} from "../../components/icons";
import { useI18n } from "../../i18n";
import { IconButton, useTTAState } from "../ui/common";

import "./voice.scss";

import type { TTAController } from "../core/controller";
import type { TTAVoiceController } from "./voiceController";
import type { CSSProperties } from "react";

const STATUS_MIN_DWELL_MS = 700;

/**
 * Stabilizes status copy so transient transitions don't cause jarring text
 * flicker. Urgent transitions (goodbye, mute, connecting, generating) update
 * immediately; other changes respect a minimum dwell time.
 */
const useStabilizedLabel = (
  target: string,
  immediate: boolean,
  ownerWindow?: Window,
) => {
  const [displayed, setDisplayed] = useState(target);
  const lastChangedAtRef = useRef(Date.now());
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const win = ownerWindow ?? window;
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
    active &&
    !state.muted &&
    (state.speaking || state.audioLevel > 0.12 || Boolean(state.interim));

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

  const isGoodbye = state.status === "off" && Boolean(state.goodbye);
  const isActive = state.status !== "off" && state.status !== "error";
  const isGenerating = isActive && Boolean(ttaState.generation);

  const isTalking =
    isActive &&
    !state.muted &&
    (state.speaking || state.audioLevel > 0.12 || Boolean(state.interim));
  const isIdle = isActive && !state.muted && !isTalking;

  // Omit transient "evaluating" ("Checking…") here so status doesn't flicker on
  // every short pause; only surface meaningful, stable user-facing states.
  const rawStatusText = isGoodbye
    ? state.goodbye!
    : state.status === "connecting" && !isTalking
    ? t("tta.voice.connecting")
    : state.muted
    ? t("tta.voice.muted")
    : isGenerating
    ? state.queuedForNextTurn
      ? t("tta.voice.queued")
      : t("tta.voice.generating")
    : t("tta.voice.listening");

  const statusText = useStabilizedLabel(
    rawStatusText,
    isGoodbye || state.muted || isGenerating || state.status === "connecting",
    tta.ownerWindow,
  );

  if (!isActive && !isGoodbye) {
    return null;
  }

  const amp = isTalking ? Math.min(1, Math.max(0.3, state.audioLevel)) : 0;
  const overlayStyle = {
    "--tta-voice-amp": amp.toFixed(2),
  } as CSSProperties;

  return (
    <div
      className={clsx("tta-voice-overlay", {
        "is-idle": isIdle,
        "is-talking": isTalking,
        "is-generating": isGenerating,
        "is-muted": isActive && state.muted,
        "is-goodbye": isGoodbye,
      })}
      style={overlayStyle}
      role="status"
      aria-live="polite"
    >
      <button
        type="button"
        className="tta-voice-overlay__trigger"
        disabled={isGoodbye}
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
            "is-goodbye": isGoodbye,
          })}
        />
      </button>
      <div className="tta-voice-overlay__status">{statusText}</div>
    </div>
  );
};

export const VoiceStagingBar = ({ voice }: { voice: TTAVoiceController }) => {
  const { t } = useI18n();
  const state = useTTAVoiceState(voice);

  const hasText = Boolean(state.buffer || state.interim);
  const isTalking =
    !state.muted &&
    (state.speaking || state.audioLevel > 0.12 || Boolean(state.interim));

  const rawLabel =
    state.status === "connecting" && !isTalking
      ? t("tta.voice.connecting")
      : state.status === "error"
      ? t("tta.voice.error")
      : state.muted
      ? t("tta.voice.muted")
      : state.status === "committing"
      ? t("tta.voice.sending")
      : state.queuedForNextTurn
      ? t("tta.voice.queued")
      : t("tta.voice.listening");

  const statusLabel = useStabilizedLabel(
    rawLabel,
    state.status === "error" || state.muted || state.status === "connecting",
  );

  if (state.status === "off") {
    return null;
  }

  const dotScale =
    (state.status === "listening" || state.status === "connecting") &&
    !state.muted
      ? 1 + Math.min(0.6, state.audioLevel * 0.6)
      : 1;

  return (
    <div
      className={clsx("tta-voice-bar", {
        "is-speaking": isTalking,
        "is-committing": state.status === "committing",
        "is-error": state.status === "error",
        "is-muted": state.muted,
      })}
      role="status"
      aria-live="polite"
    >
      <div className="tta-voice-bar__head">
        <span
          className="tta-voice-bar__dot"
          style={{ transform: `scale(${dotScale})` }}
          aria-hidden
        />
        <span className="tta-voice-bar__status">{statusLabel}</span>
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

      {state.error && <div className="tta-voice-bar__error">{state.error}</div>}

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
