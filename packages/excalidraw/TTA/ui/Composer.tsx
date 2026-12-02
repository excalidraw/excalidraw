import clsx from "clsx";
import { useLayoutEffect, useState } from "react";

import { IMAGE_MIME_TYPES, KEYS, MIME_TYPES } from "@excalidraw/common";

import {
  CloseIcon,
  ImageIcon,
  checkIcon,
  file as fileIcon,
  globeIcon,
  pencilIcon,
  SendIcon,
  playerStopFilledIcon,
} from "../../components/icons";
import {
  generateIdFromFile,
  getDataURL,
  resizeImageFile,
} from "../../data/blob";
import { fileOpen } from "../../data/filesystem";
import { useI18n } from "../../i18n";

import { VoiceStagingBar, VoiceToggleButton } from "../voice/VoiceControls";

import { IconButton, formatLines, hoursUntil, useNow } from "./common";

import type { TTAChatEntry, TTAComposerImage } from "../core/controller";
import type { TTAUIProps } from "./common";
import type { TTAState } from "../core/controller";
import type { RefObject } from "react";

const MAX_INPUT_HEIGHT = 168;

/**
 * Pasted text this long is data to work from rather than a prompt being
 * typed: it is attached to the chat instead of filling the input (the pen on
 * it puts it in the input after all).
 */
const DATA_PASTE = { chars: 600, lines: 6 };
const isDataPaste = (text: string) =>
  text.length >= DATA_PASTE.chars ||
  text.trim().split("\n").length >= DATA_PASTE.lines;

/** files that are attached as text (by type, or by name when the browser
 * knows no type for them) */
const isTextFile = (file: File) =>
  file.type.startsWith("text/") ||
  file.type === "application/json" ||
  /\.(csv|tsv|md|markdown|txt|json|ya?ml|xml|log)$/i.test(file.name);

const prepareImage = async (file: File): Promise<TTAComposerImage> => {
  const resized = await resizeImageFile(file, {
    outputType: MIME_TYPES.jpg,
    maxWidthOrHeight: 1024,
  });
  return {
    id: await generateIdFromFile(resized),
    dataURL: await getDataURL(resized),
  };
};

export const Composer = ({
  controller,
  config,
  state,
  chat,
  inputRef,
}: TTAUIProps & {
  state: TTAState;
  chat: TTAChatEntry | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) => {
  const { t } = useI18n();
  const { text, images, webSearch, data, editing } = state.composer;
  const [imageLimitHit, setImageLimitHit] = useState(false);
  const [dataLimitHit, setDataLimitHit] = useState(false);
  const now = useNow(false);
  const generating = Boolean(state.generation);
  const generatingHere =
    generating && state.generation?.chatId === state.activeChatId;
  const generatingElsewhere =
    state.generation && state.generation.chatId !== state.activeChatId
      ? controller.getChat(state.generation.chatId)
      : null;
  const quota = state.quota;
  const quotaExhausted = quota !== null && quota.remaining <= 0;
  const hoursLeft = hoursUntil(quota?.resetAt, now);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input) {
      input.style.height = "auto";
      input.style.height = `${Math.min(
        input.scrollHeight,
        MAX_INPUT_HEIGHT,
      )}px`;
      input.style.overflowY =
        input.scrollHeight > MAX_INPUT_HEIGHT ? "auto" : "hidden";
    }
  }, [text, inputRef]);

  const addData = (text: string, name?: string) =>
    setDataLimitHit(!controller.addData(text, name));

  const addFiles = async (files: File[]) => {
    for (const file of files.filter(isTextFile)) {
      try {
        addData(await file.text(), file.name);
      } catch (error) {
        console.warn("[TTA] failed to read a file", error);
      }
    }
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (!imageFiles.length) {
      return;
    }
    const prepared: TTAComposerImage[] = [];
    for (const file of imageFiles) {
      try {
        prepared.push(await prepareImage(file));
      } catch (error) {
        console.warn("[TTA] failed to process image", error);
      }
    }
    const { rejected } = controller.addComposerImages(
      prepared,
      config.maxImages,
    );
    setImageLimitHit(rejected > 0);
  };

  const openImagePicker = async () => {
    if (images.length >= config.maxImages) {
      setImageLimitHit(true);
      return;
    }
    try {
      await addFiles(
        await fileOpen({
          description: "Image",
          extensions: Object.keys(
            IMAGE_MIME_TYPES,
          ) as (keyof typeof IMAGE_MIME_TYPES)[],
          multiple: true,
        }),
      );
    } catch (error: any) {
      if (error?.name !== "AbortError") {
        console.warn("[TTA] failed to open images", error);
      }
    }
  };

  return (
    <div className="tta-composer-area">
      {generatingElsewhere && (
        <div className="tta-elsewhere">
          <span className="tta-spinner" aria-hidden />
          <span className="tta-elsewhere__text">
            {t("tta.composer.generatingElsewhere", {
              title: generatingElsewhere.title || t("tta.untitled"),
            })}
          </span>
          <button
            type="button"
            className="tta-link"
            onClick={() => controller.openChat(generatingElsewhere.id)}
          >
            {t("tta.composer.view")}
          </button>
        </div>
      )}
      {quotaExhausted && quota && (
        <div className="tta-quota-out">
          <div>
            {hoursLeft
              ? t("tta.quota.exhaustedResets", {
                  limit: quota.limit,
                  hours: hoursLeft,
                })
              : t("tta.quota.exhausted", { limit: quota.limit })}
          </div>
          {config.renderQuotaExhausted?.(quota)}
        </div>
      )}
      {config.voiceController && (
        <VoiceStagingBar voice={config.voiceController} />
      )}
      <div
        className={clsx("tta-composer", { "is-disabled": quotaExhausted })}
        // clicking anywhere in the box (padding, empty bar) focuses the input
        onMouseDown={(event) => {
          const target = event.target as HTMLElement;
          if (
            !quotaExhausted &&
            event.button === 0 &&
            !target.closest("button, textarea")
          ) {
            event.preventDefault();
            inputRef.current?.focus();
          }
        }}
        // files dropped on the box are attached (the canvas is not involved)
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onDrop={(event) => {
          const files = Array.from(event.dataTransfer.files);
          if (files.length) {
            event.preventDefault();
            event.stopPropagation();
            void addFiles(files);
          }
        }}
      >
        {!!data.length && (
          <div className="tta-composer__data">
            {data.map((item) => (
              <div
                key={item.id}
                className={clsx("tta-data-chip", {
                  "is-editing": editing?.id === item.id,
                })}
                title={item.text.slice(0, 400)}
              >
                <span className="tta-data-chip__icon">{fileIcon}</span>
                <span className="tta-data-chip__name">
                  {item.name ?? t("tta.data.pasted")}
                </span>
                <span className="tta-data-chip__size">
                  {formatLines(t, item.text.trim().split("\n").length)}
                </span>
                <button
                  type="button"
                  aria-label={t("tta.data.edit")}
                  title={t("tta.data.edit")}
                  onClick={() => {
                    controller.editData(item.id);
                    inputRef.current?.focus();
                  }}
                >
                  {pencilIcon}
                </button>
                <button
                  type="button"
                  aria-label={t("tta.data.remove")}
                  title={t("tta.data.remove")}
                  onClick={() => {
                    controller.removeData(item.id);
                    setDataLimitHit(false);
                  }}
                >
                  {CloseIcon}
                </button>
              </div>
            ))}
          </div>
        )}
        {!!images.length && (
          <div className="tta-composer__images">
            {images.map((image) => (
              <div key={image.id} className="tta-composer__image">
                <img src={image.dataURL} alt="" />
                <button
                  type="button"
                  aria-label={t("tta.composer.removeImage")}
                  onClick={() => {
                    controller.removeComposerImage(image.id);
                    setImageLimitHit(false);
                  }}
                >
                  {CloseIcon}
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="tta-composer__input"
          rows={1}
          value={text}
          disabled={quotaExhausted}
          placeholder={
            generatingHere
              ? t("tta.composer.placeholderAmend")
              : chat?.messages?.length
              ? t("tta.composer.placeholderFollowUp")
              : t("tta.composer.placeholder")
          }
          onChange={(event) => controller.setComposerText(event.target.value)}
          // the editor treats wheel over textareas as canvas wheel
          onWheelCapture={(event) => event.stopPropagation()}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (
              files.some(
                (file) => file.type.startsWith("image/") || isTextFile(file),
              )
            ) {
              event.preventDefault();
              void addFiles(files);
              return;
            }
            const pasted = event.clipboardData.getData("text/plain");
            // (into data being edited, a paste is part of the edit)
            if (!editing && isDataPaste(pasted)) {
              event.preventDefault();
              addData(pasted);
            }
          }}
          onKeyDown={(event) => {
            if (
              event.key === KEYS.ENTER &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              // editing attached data: attaches it again. While the chat's
              // turn is being drawn: adds to its request
              controller.send();
            } else if (event.key === KEYS.ESCAPE && editing) {
              event.preventDefault();
              event.stopPropagation();
              controller.finishDataEdit(false);
            }
          }}
        />
        <div className="tta-composer__bar">
          <IconButton
            icon={ImageIcon}
            label={t("tta.composer.attachImage")}
            disabled={quotaExhausted}
            onClick={openImagePicker}
          />
          {config.webSearch && (
            <IconButton
              icon={globeIcon}
              label={t("tta.composer.webSearch")}
              active={webSearch}
              disabled={quotaExhausted}
              onClick={controller.toggleWebSearch}
            />
          )}
          {config.voiceController && (
            <VoiceToggleButton
              voice={config.voiceController}
              disabled={quotaExhausted}
            />
          )}
          <span className="tta-composer__spacer" />
          {editing ? (
            <button
              type="button"
              className="tta-send"
              aria-label={t("tta.data.done")}
              title={t("tta.data.done")}
              onClick={() => controller.finishDataEdit(true)}
            >
              {checkIcon}
            </button>
          ) : generating ? (
            <button
              type="button"
              className="tta-send is-stop"
              aria-label={t("tta.composer.stop")}
              title={t("tta.composer.stop")}
              onClick={controller.stop}
            >
              {playerStopFilledIcon}
            </button>
          ) : (
            <button
              type="button"
              className="tta-send"
              aria-label={t("tta.composer.send")}
              title={t("tta.composer.send")}
              disabled={
                quotaExhausted ||
                (!text.trim() && !images.length && !data.length)
              }
              onClick={() => controller.send()}
            >
              {SendIcon}
            </button>
          )}
        </div>
      </div>
      {editing && <div className="tta-hint">{t("tta.data.editing")}</div>}
      {dataLimitHit && (
        <div className="tta-hint is-warn" role="alert">
          {t("tta.data.limit")}
        </div>
      )}
      {imageLimitHit && (
        <div className="tta-hint is-warn" role="alert">
          {config.renderImageLimit?.(config.maxImages) ??
            (config.maxImages === 1
              ? t("tta.composer.maxImages_one")
              : t("tta.composer.maxImages", { count: config.maxImages }))}
        </div>
      )}
      {quota && !quotaExhausted && (
        <div className={clsx("tta-hint", { "is-warn": quota.remaining <= 3 })}>
          {t("tta.quota.left", {
            remaining: quota.remaining,
            limit: quota.limit,
          })}
          {quota.remaining <= 3 && hoursLeft
            ? ` · ${t("tta.quota.resetsIn", { hours: hoursLeft })}`
            : ""}
        </div>
      )}
    </div>
  );
};
