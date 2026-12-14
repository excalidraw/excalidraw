import clsx from "clsx";

import type { ListType, TextStyleToggleKey } from "@excalidraw/element";

import { t } from "../i18n";

import {
  TextBoldIcon,
  TextBulletListIcon,
  TextChecklistIcon,
  TextItalicIcon,
  TextNumberedListIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "./icons";

import "./TextStyleToggles.scss";

import type { TextStyleToolbarState } from "../actions/textStyleState";

const OPTIONS = [
  { key: "bold", label: "labels.textBold", icon: TextBoldIcon },
  { key: "italic", label: "labels.textItalic", icon: TextItalicIcon },
  { key: "underline", label: "labels.textUnderline", icon: TextUnderlineIcon },
  {
    key: "strikethrough",
    label: "labels.textStrikethrough",
    icon: TextStrikethroughIcon,
  },
] as const;

const LIST_OPTIONS = [
  {
    type: "bullet",
    key: "bulletList",
    label: "labels.textBulletList",
    icon: TextBulletListIcon,
  },
  {
    type: "numbered",
    key: "numberedList",
    label: "labels.textNumberedList",
    icon: TextNumberedListIcon,
  },
  {
    type: "checklist",
    key: "checklist",
    label: "labels.textChecklist",
    icon: TextChecklistIcon,
  },
] as const;

const toAriaPressed = (value: "on" | "off" | "mixed") =>
  value === "on" ? "true" : value === "mixed" ? "mixed" : "false";

/**
 * The bold, italic, underline and strikethrough toggles (§10). Each is
 * tri-state: `aria-pressed` is "true", "false" or "mixed" (`.is-mixed`),
 * which `RadioSelection` can't show. Text with RTL characters can't show
 * styles, so they're disabled there. Then the bulleted, numbered and
 * checklist toggles (§13), "on" when every line they'd act on is such an
 * item. Lists are plain text, so they work on any text.
 */
export const TextStyleToggles = ({
  state,
  onToggle,
  onToggleList,
}: {
  state: TextStyleToolbarState;
  onToggle: (key: TextStyleToggleKey) => void;
  onToggleList: (type: ListType) => void;
}) => {
  const rtlTitle = state.rtl ? t("labels.textStyleRtlUnsupported") : undefined;

  return (
    <fieldset className="TextStyleToggles">
      <legend>{t("labels.textStyle")}</legend>
      <div className="buttonList" title={rtlTitle}>
        {OPTIONS.map(({ key, label, icon }) => {
          const value = state.rtl ? "off" : state[key];
          return (
            <button
              key={key}
              type="button"
              className={clsx({
                active: value === "on",
                "is-mixed": value === "mixed",
              })}
              title={
                rtlTitle ??
                (value === "mixed"
                  ? `${t(label)} (${t("labels.mixedValue")})`
                  : t(label))
              }
              aria-label={t(label)}
              aria-pressed={toAriaPressed(value)}
              disabled={state.rtl}
              data-testid={`textStyle-${key}`}
              onClick={() => onToggle(key)}
            >
              {icon}
            </button>
          );
        })}
        {LIST_OPTIONS.map(({ type, key, label, icon }) => {
          const value = state[key];
          return (
            <button
              key={key}
              type="button"
              className={clsx({
                active: value === "on",
                "is-mixed": value === "mixed",
              })}
              title={
                value === "mixed"
                  ? `${t(label)} (${t("labels.mixedValue")})`
                  : t(label)
              }
              aria-label={t(label)}
              aria-pressed={toAriaPressed(value)}
              data-testid={`textList-${type}`}
              onClick={() => onToggleList(type)}
            >
              {icon}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
};
