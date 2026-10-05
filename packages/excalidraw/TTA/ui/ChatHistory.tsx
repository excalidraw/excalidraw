import clsx from "clsx";
import { useMemo, useState } from "react";

import { TrashIcon, pencilIcon, searchIcon } from "../../components/icons";
import { useI18n } from "../../i18n";
import { getLatestResult } from "../core/controller";

import { IconButton, dayGroupKey, formatRelativeTime, useNow } from "./common";
import { Thumb } from "./Thumb";

import type { TTAController, TTAState } from "../core/controller";
import type { TTAChat } from "../core/types";

export const ChatRow = ({
  controller,
  chat,
  state,
  now,
  compact,
  onOpen,
}: {
  controller: TTAController;
  chat: TTAChat;
  state: TTAState;
  now: number;
  compact?: boolean;
  onOpen?: () => void;
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<"idle" | "rename" | "confirm">("idle");
  const [title, setTitle] = useState(chat.title);
  const result = getLatestResult(chat);
  const displayTitle = chat.title || t("tta.untitled");

  if (mode === "confirm") {
    return (
      <div className="tta-row is-confirm">
        <span className="tta-row__confirm-text">
          {t("tta.deleteChatPrompt", { title: displayTitle })}
        </span>
        <button
          type="button"
          className="tta-btn"
          onClick={() => setMode("idle")}
        >
          {t("tta.cancel")}
        </button>
        <button
          type="button"
          className="tta-btn tta-btn--danger"
          onClick={() => controller.deleteChat(chat.id)}
        >
          {t("tta.delete")}
        </button>
      </div>
    );
  }

  if (mode === "rename") {
    const commit = () => {
      controller.renameChat(chat.id, title);
      setMode("idle");
    };
    return (
      <div className="tta-row is-rename">
        <input
          className="tta-row__input"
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
              setMode("idle");
            }
          }}
        />
      </div>
    );
  }

  const open = () => {
    controller.openChat(chat.id);
    onOpen?.();
  };

  return (
    <div
      className={clsx("tta-row", {
        "is-active": state.activeChatId === chat.id,
        "is-compact": compact,
      })}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          open();
        }
      }}
    >
      <div className="tta-row__thumb">
        {result?.skeletons && (
          <Thumb
            cacheKey={`row-${result.id}`}
            skeletons={result.skeletons}
            maxHeight={30}
          />
        )}
      </div>
      <div className="tta-row__title">{displayTitle}</div>
      <div className="tta-row__meta">
        {state.generation?.chatId === chat.id ? (
          <span className="tta-spinner" aria-hidden />
        ) : (
          formatRelativeTime(chat.updatedAt, now, t)
        )}
      </div>
      {!compact && (
        <div
          className="tta-row__actions"
          onClick={(event) => event.stopPropagation()}
        >
          <IconButton
            icon={pencilIcon}
            label={t("tta.rename")}
            onClick={() => {
              setTitle(chat.title);
              setMode("rename");
            }}
          />
          <IconButton
            icon={TrashIcon}
            label={t("tta.delete")}
            className="is-danger"
            onClick={() => setMode("confirm")}
          />
        </div>
      )}
    </div>
  );
};

export const ChatHistory = ({
  controller,
  state,
  onOpen,
}: {
  controller: TTAController;
  state: TTAState;
  onOpen: () => void;
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const now = useNow(true, 60_000);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const result: { key: ReturnType<typeof dayGroupKey>; chats: TTAChat[] }[] =
      [];
    [...state.chats]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter(
        (chat) =>
          !q ||
          chat.title.toLowerCase().includes(q) ||
          chat.messages.some(
            (message) =>
              message.role === "user" && message.text.toLowerCase().includes(q),
          ),
      )
      .forEach((chat) => {
        const key = dayGroupKey(chat.updatedAt, now);
        const group = result.find((entry) => entry.key === key);
        if (group) {
          group.chats.push(chat);
        } else {
          result.push({ key, chats: [chat] });
        }
      });
    return result;
  }, [query, state.chats, now]);

  return (
    <div className="tta-history">
      <label className="tta-search">
        <span className="tta-search__icon">{searchIcon}</span>
        <input
          autoFocus
          placeholder={t("tta.searchChats")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.stopPropagation();
              setQuery("");
            }
          }}
        />
      </label>
      <div className="tta-history__list">
        {!groups.length && (
          <div className="tta-history__empty">
            {query ? t("tta.noChatsMatch") : t("tta.noChats")}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.key}>
            <div className="tta-section-head">
              <span>{t(group.key)}</span>
            </div>
            {group.chats.map((chat) => (
              <ChatRow
                key={chat.id}
                controller={controller}
                chat={chat}
                state={state}
                now={now}
                onOpen={onOpen}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};
