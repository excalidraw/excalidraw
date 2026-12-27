import React from "react";

import { languages, useI18n } from "../i18n";

import type { Language } from "../i18n";

/**
 * Renders a `<select>` with all available languages, for use as a
 * language picker inside `<Excalidraw>` (e.g. within `MainMenu`).
 *
 * This is a controlled component: pass the same `langCode` you pass to
 * `<Excalidraw langCode={...}>`, and update it in `onLanguageChange`.
 * (The editor UI only re-renders in the new language when the
 * `langCode` prop changes, so language state must live with the caller
 * rather than inside this component.) When `langCode` is omitted, the
 * currently active editor language is used for display.
 */
export const LanguageList = ({
  langCode: langCodeProp,
  onLanguageChange,
  style,
  className,
}: {
  langCode?: Language["code"];
  onLanguageChange: (langCode: Language["code"]) => void;
  style?: React.CSSProperties;
  className?: string;
}) => {
  const { t, langCode: contextLangCode } = useI18n();
  const langCode = langCodeProp ?? contextLangCode;

  return (
    <select
      className={className ?? "dropdown-select dropdown-select__language"}
      onChange={({ target }) =>
        onLanguageChange(target.value as Language["code"])
      }
      value={langCode}
      aria-label={t("buttons.selectLanguage")}
      style={style}
    >
      {languages.map((lang) => (
        <option key={lang.code} value={lang.code}>
          {lang.label}
        </option>
      ))}
    </select>
  );
};
