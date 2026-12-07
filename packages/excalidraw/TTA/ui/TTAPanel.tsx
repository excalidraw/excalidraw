import clsx from "clsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { isDevEnv } from "@excalidraw/common";

import {
  MagicIcon,
  PlusIcon,
  chevronLeftIcon,
  historyIcon,
  pencilIcon,
} from "../../components/icons";
import { useI18n } from "../../i18n";
import { getLatestAssistant, getTurnNumber } from "../core/controller";

import { ChatHistory, ChatRow } from "./ChatHistory";
import { Composer } from "./Composer";
import {
  IconButton,
  TurnSlug,
  formatLines,
  useNow,
  useTTAState,
} from "./common";
import { ResultCard } from "./ResultCard";

import type { TTAChatEntry, TTAController, TTAState } from "../core/controller";
import type { TTAChat, TTAUnsentMessage, TTAUserMessage } from "../core/types";
import type { TTAUIProps } from "./common";
import type { ReactNode } from "react";

/** the user message an assistant message (at `index`) answers — superseded
 * retry attempts may sit in between */
const getPrompt = (chat: TTAChat, index: number) => {
  for (let i = index - 1; i >= 0; i--) {
    const message = chat.messages[i];
    if (message.role === "user") {
      return message;
    }
  }
  return null;
};

const EXAMPLES = [
  "tta.empty.examples.flowchart",
  "tta.empty.examples.wireframe",
  "tta.empty.examples.mindmap",
  "tta.empty.examples.architecture",
] as const;

const Toolbar = ({
  controller,
  state,
  chat,
  focusComposer,
}: {
  controller: TTAController;
  state: TTAState;
  chat: TTAChatEntry | null;
  focusComposer: () => void;
}) => {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");

  if (state.view === "history") {
    return (
      <div className="tta-toolbar">
        <button
          type="button"
          className="tta-toolbar__back"
          onClick={() => {
            controller.setView("chat");
            focusComposer();
          }}
        >
          {chevronLeftIcon}
          <span>{t("tta.chats")}</span>
        </button>
        <div className="tta-toolbar__actions">
          <IconButton
            icon={PlusIcon}
            label={t("tta.newChat")}
            onClick={() => {
              controller.newChat();
              focusComposer();
            }}
          />
        </div>
      </div>
    );
  }

  const commit = () => {
    if (chat) {
      controller.renameChat(chat.id, title);
    }
    setEditing(false);
  };

  return (
    <div className="tta-toolbar">
      {editing && chat ? (
        <input
          className="tta-toolbar__title-input"
          value={title}
          maxLength={80}
          autoFocus
          onChange={(event) => setTitle(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              commit();
            } else if (event.key === "Escape") {
              event.stopPropagation();
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className={clsx("tta-toolbar__title", { "is-placeholder": !chat })}
          disabled={!chat}
          title={chat ? t("tta.rename") : undefined}
          onClick={() => {
            if (chat) {
              setTitle(chat.title);
              setEditing(true);
            }
          }}
        >
          <span>
            {chat ? chat.title || t("tta.untitled") : t("tta.newChat")}
          </span>
          {chat && (
            <span className="tta-toolbar__title-edit">{pencilIcon}</span>
          )}
        </button>
      )}
      <div className="tta-toolbar__actions">
        {isDevEnv() && (
          // development only: send follow-ups as v1 (always drawn) or v2 (may
          // come back as a patch), to compare the two on the same prompt
          <button
            type="button"
            className={clsx("tta-dev-switch", { "is-on": state.edits })}
            title="Development: follow-ups on a drawing may be answered with a patch (v2). Click to switch."
            onClick={() => controller.setEdits(!state.edits)}
          >
            {state.edits ? "v2" : "v1"}
          </button>
        )}
        <IconButton
          icon={historyIcon}
          label={t("tta.chats")}
          onClick={() => controller.setView("history")}
        />
        <IconButton
          icon={PlusIcon}
          label={t("tta.newChat")}
          disabled={!chat}
          onClick={() => {
            controller.newChat();
            focusComposer();
          }}
        />
      </div>
    </div>
  );
};

const EmptyState = ({
  controller,
  config,
  state,
  focusComposer,
}: TTAUIProps & { state: TTAState; focusComposer: () => void }) => {
  const { t } = useI18n();
  const now = useNow(true, 60_000);
  const recent = useMemo(
    () =>
      [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3),
    [state.chats],
  );
  return (
    <div className="tta-empty">
      <div className="tta-empty__hero">
        <div className="tta-empty__icon">{MagicIcon}</div>
        <div className="tta-empty__title">{t("tta.empty.title")}</div>
        <div className="tta-empty__text">{t("tta.empty.text")}</div>
      </div>
      <div className="tta-chips">
        {EXAMPLES.map((key) => (
          <button
            key={key}
            type="button"
            className="tta-chip"
            onClick={() => {
              controller.setComposerText(t(key));
              focusComposer();
            }}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {!!recent.length && (
        <div className="tta-recent">
          <div className="tta-section-head">
            <span>{t("tta.recent")}</span>
            <button
              type="button"
              className="tta-link"
              onClick={() => controller.setView("history")}
            >
              {t("tta.allChats")}
            </button>
          </div>
          {recent.map((chat) => (
            <ChatRow
              key={chat.id}
              controller={controller}
              chat={chat}
              state={state}
              now={now}
              compact
              onOpen={focusComposer}
            />
          ))}
        </div>
      )}
      {config.renderWelcome && (
        <div className="tta-host-slot">{config.renderWelcome()}</div>
      )}
    </div>
  );
};

const UserBubble = ({
  controller,
  message,
  turnSlug,
}: {
  controller: TTAController;
  message: TTAUserMessage;
  /** development only */
  turnSlug?: ReactNode;
}) => {
  const { t } = useI18n();
  return (
    <div className="tta-user">
      {turnSlug}
      {/* (attached text alone is a prompt too: then there is no bubble) */}
      {(message.text || !!message.images?.length) && (
        <div
          className="tta-user__bubble"
          title={new Date(message.createdAt).toLocaleString()}
        >
          {message.images?.map((image, index) => (
            <img key={index} src={image} alt="" className="tta-user__image" />
          ))}
          {message.text && <div>{message.text}</div>}
        </div>
      )}
      {!!message.data?.length && (
        <div className="tta-user__data">
          {message.data.map((item, index) => (
            <button
              key={index}
              type="button"
              className="tta-data-chip"
              title={t("tta.data.reattach")}
              onClick={() => controller.addData(item.text, item.name)}
            >
              <span className="tta-data-chip__name">
                {item.name ?? t("tta.data.pasted")}
              </span>
              <span className="tta-data-chip__size">
                {formatLines(t, item.text.trim().split("\n").length)}
              </span>
            </button>
          ))}
        </div>
      )}
      {message.text && (
        <button
          type="button"
          className="tta-user__reuse"
          title={t("tta.result.reuseTitle")}
          onClick={() => controller.setComposerText(message.text)}
        >
          {t("tta.result.reuse")}
        </button>
      )}
    </div>
  );
};

/** something said in voice mode that wasn't sent: kept so it can be reused */
const UnsentBubble = ({
  controller,
  chatId,
  message,
}: {
  controller: TTAController;
  chatId: string;
  message: TTAUnsentMessage;
}) => {
  const { t } = useI18n();
  const slug = isDevEnv() ? message.voice?.slug : undefined;
  return (
    <div className="tta-user is-unsent">
      {slug && <TurnSlug chatId={chatId} slug={slug} />}
      <div
        className="tta-user__bubble"
        title={`${t(`tta.unsent.${message.reason}`)}\n${new Date(
          message.createdAt,
        ).toLocaleString()}`}
      >
        {message.text}
      </div>
      <div className="tta-user__footer">
        <span className="tta-user__unsent">{t("tta.unsent.label")}</span>
        <button
          type="button"
          className="tta-user__reuse"
          title={t("tta.result.reuseTitle")}
          onClick={() => controller.setComposerText(message.text)}
        >
          {t("tta.result.reuse")}
        </button>
      </div>
    </div>
  );
};

const MessageList = ({
  controller,
  state,
  chat,
}: {
  controller: TTAController;
  state: TTAState;
  chat: TTAChat;
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const latestId = getLatestAssistant(chat)?.id;
  const busy = Boolean(state.generation);
  const quotaExhausted = state.quota !== null && state.quota.remaining <= 0;

  // stay pinned to the bottom while content grows (new turns, thumbnails)
  useEffect(() => {
    const list = listRef.current;
    const content = contentRef.current;
    if (!list || !content || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (stickRef.current) {
        list.scrollTop = list.scrollHeight;
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    stickRef.current = true;
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [chat.id, chat.messages.length]);

  const getTurnSlug = (messageId: string) => {
    const turn = isDevEnv() ? getTurnNumber(chat.messages, messageId) : null;
    return turn === null ? null : <TurnSlug chatId={chat.id} turn={turn} />;
  };

  return (
    <div
      className="tta-list"
      ref={listRef}
      // only the user unsticks (scrolling up); reaching the bottom re-sticks.
      // Programmatic scrolls racing async growth must not unstick.
      onWheel={(event) => {
        if (event.deltaY < 0) {
          stickRef.current = false;
        }
      }}
      onScroll={(event) => {
        const el = event.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 8) {
          stickRef.current = true;
        }
      }}
    >
      <div className="tta-list__content" ref={contentRef}>
        {chat.messages.map((message, index) =>
          message.role === "assistant" &&
          message.superseded ? null : message.role === "unsent" ? (
            <UnsentBubble
              key={message.id}
              controller={controller}
              chatId={chat.id}
              message={message}
            />
          ) : message.role === "user" ? (
            <UserBubble
              key={message.id}
              controller={controller}
              message={message}
              turnSlug={getTurnSlug(message.id)}
            />
          ) : (
            <ResultCard
              key={message.id}
              controller={controller}
              message={message}
              isLatest={message.id === latestId}
              isBusy={busy}
              isQuotaExhausted={quotaExhausted}
              webSearch={Boolean(getPrompt(chat, index)?.webSearch)}
              turnSlug={getTurnSlug(message.id)}
            />
          ),
        )}
      </div>
    </div>
  );
};

/** the AI sidebar tab's content */
export const TTAPanel = ({ controller, config }: TTAUIProps) => {
  const state = useTTAState(controller);
  const chat = controller.getChat(state.activeChatId);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const focusComposer = () =>
    requestAnimationFrame(() => inputRef.current?.focus());

  // the tab content remounts whenever the tab is (re)opened; chats load
  // the first time
  useEffect(() => {
    controller.ensureHydrated();
    focusComposer();
  }, [controller]);

  return (
    <div className="tta-root">
      <Toolbar
        controller={controller}
        state={state}
        chat={chat}
        focusComposer={focusComposer}
      />
      {state.view === "history" ? (
        <ChatHistory
          controller={controller}
          state={state}
          onOpen={focusComposer}
        />
      ) : (
        <>
          {chat && !chat.messages ? (
            // the chat is loading
            <div className="tta-list" />
          ) : chat?.messages?.length ? (
            <MessageList
              controller={controller}
              state={state}
              chat={chat as TTAChat}
            />
          ) : (
            <EmptyState
              controller={controller}
              config={config}
              state={state}
              focusComposer={focusComposer}
            />
          )}
          <Composer
            controller={controller}
            config={config}
            state={state}
            chat={chat}
            inputRef={inputRef}
          />
        </>
      )}
    </div>
  );
};
