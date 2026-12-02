import clsx from "clsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { copyTextToSystemClipboard } from "../../clipboard";

import type { ReactNode } from "react";

import type { TTAController } from "../core/controller";
import type { TTAQuota } from "../core/types";
import type { TTAVoiceController } from "../voice/voiceController";
import type { t as translate } from "../../i18n";

export type TTAUIConfig = {
  maxImages: number;
  /** show the web search toggle */
  webSearch: boolean;
  /** optional voice mode controller (when host passes `<TTA voice={...} />`) */
  voiceController?: TTAVoiceController | null;
  /** replaces the default "max N images" hint (e.g. with an upsell) */
  renderImageLimit?: (maxImages: number) => ReactNode;
  /** host content under the empty state (storage notice, BYOK link…) */
  renderWelcome?: () => ReactNode;
  /** host content shown when the quota is exhausted (e.g. an upsell) */
  renderQuotaExhausted?: (quota: TTAQuota) => ReactNode;
};

export type TTAUIProps = { controller: TTAController; config: TTAUIConfig };

export const useTTAState = (controller: TTAController) =>
  useSyncExternalStore(controller.subscribe, controller.getSnapshot);

/** `Date.now()`, re-rendered every `intervalMs` while `active` */
export const useNow = (active: boolean, intervalMs = 1000) => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) {
      return;
    }
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(interval);
  }, [active, intervalMs]);
  return now;
};

export const IconButton = ({
  icon,
  label,
  onClick,
  active,
  disabled,
  className,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) => (
  <button
    type="button"
    className={clsx("tta-icon-btn", className, { "is-active": active })}
    onClick={onClick}
    aria-label={label}
    aria-pressed={active}
    title={label}
    disabled={disabled}
  >
    {icon}
  </button>
);

const COPIED_NOTICE_MS = 1200;

/** copies text to the clipboard; `copied` is true for a moment after */
export const useCopy = () => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  const copy = async (text: string) => {
    try {
      await copyTextToSystemClipboard(text);
    } catch (error) {
      console.warn("[TTA] failed to copy", error);
      return;
    }
    setCopied(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => setCopied(false),
      COPIED_NOTICE_MS,
    );
  };
  return [copied, copy] as const;
};

/**
 * Development only: the name of a turn within its chat (`t12`), or of
 * something said in voice mode (`v7`), shown over its messages on hover. A
 * click copies it with the chat's id (`<chatId>/t12`), the form the CLI
 * takes.
 */
export const TurnSlug = ({
  chatId,
  turn,
  slug = `t${turn}`,
}: {
  chatId: string;
  turn?: number;
  slug?: string;
}) => {
  const [copied, copy] = useCopy();
  const reference = `${chatId}/${slug}`;
  return (
    <button
      type="button"
      className={clsx("tta-turn-slug", { "is-copied": copied })}
      title={`Copy ${reference}`}
      onClick={() => copy(reference)}
    >
      {copied ? "copied" : slug}
    </button>
  );
};

// -----------------------------------------------------------------------------
// formatting

/** `42 lines`: the size of attached text */
export const formatLines = (t: typeof translate, count: number) =>
  count === 1 ? t("tta.data.lines_one") : t("tta.data.lines", { count });

export const formatElapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export const formatDuration = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

const startOfDay = (ts: number) => {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

const daysBetween = (ts: number, now: number) =>
  Math.round((startOfDay(now) - startOfDay(ts)) / 86_400_000);

export const formatRelativeTime = (
  ts: number,
  now: number,
  t: typeof translate,
) => {
  const diff = now - ts;
  if (diff < 60_000) {
    return t("tta.time.justNow");
  }
  if (diff < 3_600_000) {
    return t("tta.time.minutesAgo", { count: Math.floor(diff / 60_000) });
  }
  const days = daysBetween(ts, now);
  if (days === 0) {
    return t("tta.time.hoursAgo", { count: Math.floor(diff / 3_600_000) });
  }
  if (days === 1) {
    return t("tta.time.yesterday");
  }
  return new Date(ts).toLocaleDateString(
    undefined,
    days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" },
  );
};

export const dayGroupKey = (ts: number, now: number) => {
  const days = daysBetween(ts, now);
  return days === 0
    ? "tta.groups.today"
    : days === 1
    ? "tta.groups.yesterday"
    : days < 7
    ? "tta.groups.previous7Days"
    : "tta.groups.older";
};

export const hoursUntil = (ts: number | undefined, now: number) =>
  ts ? Math.max(1, Math.round((ts - now) / 3_600_000)) : null;
