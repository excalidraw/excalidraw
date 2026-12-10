import clsx from "clsx";

import type { TextStyleToggleKey } from "@excalidraw/element";

import { t } from "../i18n";

import {
  TextBoldIcon,
  TextItalicIcon,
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

/**
 * The bold, italic, underline and strikethrough toggles (§10). Each is
 * tri-state: `aria-pressed` is "true", "false" or "mixed" (`.is-mixed`),
 * which `RadioSelection` can't show. Text with RTL characters can't show
 * styles, so they're disabled there.
 */
export const TextStyleToggles = ({
  state,
  onToggle,
}: {
  state: TextStyleToolbarState;
  onToggle: (key: TextStyleToggleKey) => void;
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
              aria-pressed={
                value === "on" ? "true" : value === "mixed" ? "mixed" : "false"
              }
              disabled={state.rtl}
              data-testid={`textStyle-${key}`}
              onClick={() => onToggle(key)}
            >
              {icon}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
};
