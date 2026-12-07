import clsx from "clsx";
import { useEffect, useState } from "react";

import { MIME_TYPES, isDarwin, randomId } from "@excalidraw/common";

import DropdownMenu from "../../components/dropdownMenu/DropdownMenu";
import {
  DotsIcon,
  RetryIcon,
  UndoIcon,
  alertTriangleIcon,
  checkIcon,
  playerStopFilledIcon,
  stackPushIcon,
} from "../../components/icons";
import { serializeLibraryAsJSON } from "../../data/json";
import { useI18n } from "../../i18n";
import { getErrorCopyKey } from "../core/errors";
import { getResultSkeletons } from "../core/types";

import { IconButton, formatDuration, formatElapsed, useNow } from "./common";
import { Thumb } from "./Thumb";

import type { TTAController } from "../core/controller";
import type { TTAAssistantMessage } from "../core/types";
import type { ReactNode } from "react";

const StreamingCard = ({
  message,
  turnSlug,
}: {
  message: TTAAssistantMessage;
  turnSlug?: ReactNode;
}) => {
  const { t } = useI18n();
  const now = useNow(true);
  if (message.status.kind !== "streaming") {
    return null;
  }
  const count = getResultSkeletons(message.result).length;
  return (
    <div className="tta-card tta-card--streaming">
      <div className="tta-progress" />
      {turnSlug}
      <div className="tta-card__row" aria-live="polite">
        <span className="tta-spinner" aria-hidden />
        <span className="tta-card__label">
          {message.status.label ??
            (count ? (
              <>
                {t("tta.result.drawing")}{" "}
                <b>{t("tta.result.elements", { count })}</b>
              </>
            ) : (
              t("tta.result.thinking")
            ))}
        </span>
        <span className="tta-card__meta">
          {formatElapsed(now - message.status.startedAt)}
        </span>
      </div>
    </div>
  );
};

export const ResultCard = ({
  controller,
  message,
  isLatest,
  isBusy,
  isQuotaExhausted,
  webSearch,
  turnSlug,
}: {
  controller: TTAController;
  message: TTAAssistantMessage;
  isLatest: boolean;
  isBusy: boolean;
  isQuotaExhausted: boolean;
  /** the prompt was sent with web search on */
  webSearch: boolean;
  /** development only */
  turnSlug?: ReactNode;
}) => {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [onCanvas, setOnCanvas] = useState(() =>
    controller.isOnCanvas(message.id),
  );
  const { status } = message;

  useEffect(() => {
    setOnCanvas(controller.isOnCanvas(message.id));
  }, [controller, message.id, status.kind]);

  if (status.kind === "streaming") {
    return <StreamingCard message={message} turnSlug={turnSlug} />;
  }

  const skeletons = getResultSkeletons(message.result);
  const hasResult = Boolean(skeletons.length);
  // an edit of the drawing that is there: nothing of its own to show or insert
  const edit = message.result?.kind === "patch" ? message.result : null;
  const failed = status.kind === "error";
  const stopped = status.kind === "stopped";
  const count = skeletons.length;
  const canGenerate = !isBusy && !isQuotaExhausted;
  // e.g. an image-only turn a host restored without its images
  const canRetry = controller.canRetry(message.id);

  const showOrInsert = () => {
    controller.showOrInsert(message.id);
    setOnCanvas(true);
  };

  let statusLine;
  if (status.kind === "done") {
    statusLine = (
      <>
        <span className="tta-status-icon is-ok">{checkIcon}</span>
        <span>
          {edit
            ? `${t(
                edit.changed === 0 && edit.removed === 0 && !edit.added.length
                  ? "tta.result.noChange"
                  : "tta.result.edited",
              )} · ${formatDuration(status.elapsedMs)}`
            : count
            ? `${t("tta.result.elements", { count })} · ${formatDuration(
                status.elapsedMs,
              )}`
            : t("tta.result.empty")}
        </span>
      </>
    );
  } else if (stopped) {
    statusLine = (
      <>
        <span className="tta-status-icon">{playerStopFilledIcon}</span>
        <span>
          {count && message.kept
            ? t("tta.result.stoppedKept", { count })
            : t("tta.result.stopped")}
        </span>
      </>
    );
  } else {
    statusLine = (
      <>
        <span className="tta-status-icon is-error">{alertTriangleIcon}</span>
        <span>
          {t(
            getErrorCopyKey(
              status.error,
              typeof navigator !== "undefined" && !navigator.onLine,
              webSearch,
            ),
          )}
        </span>
      </>
    );
  }

  const note =
    status.kind === "done" && edit?.errors?.length
      ? t("tta.result.editedPartly")
      : status.kind === "done" && status.warning
      ? t("tta.result.truncated")
      : (failed || stopped) && message.kept
      ? message.hadBaseline
        ? t("tta.result.keptWithUndo", {
            shortcut: isDarwin ? "⌘Z" : "Ctrl+Z",
          })
        : t("tta.result.kept")
      : failed
      ? t("tta.result.nothingDrawn")
      : null;

  return (
    <div className={clsx("tta-card", { "is-error": failed })}>
      {turnSlug}
      {hasResult && (
        <div
          className="tta-card__preview"
          role="button"
          tabIndex={0}
          draggable
          title={
            onCanvas
              ? t("tta.result.hintOnCanvas")
              : t("tta.result.hintNotOnCanvas")
          }
          onMouseEnter={() => setOnCanvas(controller.isOnCanvas(message.id))}
          onClick={showOrInsert}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              showOrInsert();
            }
          }}
          onDragStart={(event) => {
            // dropped through the editor's library-item path → an untracked
            // copy at the drop point
            event.dataTransfer.setData(
              MIME_TYPES.excalidrawlib,
              serializeLibraryAsJSON([
                {
                  id: randomId(),
                  status: "unpublished",
                  elements: controller.getDragElements(message.id),
                  created: Date.now(),
                },
              ]),
            );
            event.dataTransfer.effectAllowed = "copy";
          }}
        >
          <Thumb
            cacheKey={message.id}
            skeletons={skeletons}
            maxHeight={132}
            className={clsx({ "is-partial": failed || stopped })}
          />
          <span className={clsx("tta-card__hint", { "is-on": onCanvas })}>
            {onCanvas
              ? t("tta.result.showOnCanvas")
              : t("tta.result.addToCanvas")}
          </span>
        </div>
      )}
      <div className="tta-card__row">
        <span className="tta-card__status">{statusLine}</span>
        <span className="tta-card__actions">
          {isLatest && status.kind === "done" && canRetry && (
            <IconButton
              icon={RetryIcon}
              label={t("tta.result.regenerate")}
              disabled={!canGenerate}
              onClick={() => controller.retry(message.id)}
            />
          )}
          {(hasResult || isLatest) && (
            <DropdownMenu open={menuOpen}>
              <DropdownMenu.Trigger
                className="tta-icon-btn tta-menu-trigger"
                onToggle={() => setMenuOpen(!menuOpen)}
                title={t("tta.more")}
              >
                {DotsIcon}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content
                onClickOutside={() => setMenuOpen(false)}
                onSelect={() => setMenuOpen(false)}
              >
                {hasResult && (
                  <DropdownMenu.Item
                    icon={stackPushIcon}
                    onSelect={() => controller.insertCopy(message.id)}
                  >
                    {t("tta.result.insertCopy")}
                  </DropdownMenu.Item>
                )}
                {isLatest && !isBusy && (
                  <DropdownMenu.Item
                    icon={UndoIcon}
                    onSelect={() => controller.undoTurn(message.id)}
                  >
                    {t("tta.result.undoTurn")}
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu>
          )}
        </span>
      </div>
      {note && <div className="tta-card__note">{note}</div>}
      {(failed || stopped) && isLatest && canRetry && (
        <div className="tta-card__cta">
          <button
            type="button"
            className="tta-btn tta-btn--primary"
            disabled={!canGenerate}
            onClick={() => controller.retry(message.id)}
          >
            {RetryIcon}
            {t("tta.result.retry")}
          </button>
        </div>
      )}
    </div>
  );
};
