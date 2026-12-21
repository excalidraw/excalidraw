import { act, render } from "@testing-library/react";

import { EditorJotaiProvider } from "../editor-jotai";
import { defaultLang, setLanguage } from "../i18n";
import arabicLangData from "../locales/ar-SA.json";
import fallbackLangData from "../locales/en.json";

import Trans from "./Trans";

import type { TranslationKeys } from "../i18n";

describe("Test <Trans/>", () => {
  it.each<{
    locale: string;
    i18nKey: TranslationKeys;
    role: "button" | "link";
  }>([
    { locale: "hi-IN", i18nKey: "errorSplash.headingMain", role: "button" },
    {
      locale: "ar-SA",
      i18nKey: "errorSplash.clearCanvasMessage",
      role: "button",
    },
    {
      locale: "he-IL",
      i18nKey: "errorSplash.clearCanvasMessage",
      role: "button",
    },
    { locale: "ar-SA", i18nKey: "publishSuccessDialog.content", role: "link" },
    { locale: "he-IL", i18nKey: "publishSuccessDialog.content", role: "link" },
    { locale: "fa-IR", i18nKey: "publishSuccessDialog.content", role: "link" },
    { locale: "fa-IR", i18nKey: "publishDialog.noteDescription", role: "link" },
    { locale: "ar-SA", i18nKey: "publishDialog.noteDescription", role: "link" },
  ])(
    "keeps the action usable in $locale: $i18nKey",
    async ({ locale, i18nKey, role }) => {
      await act(() => setLanguage({ code: locale, label: locale }));
      try {
        const { getByRole, unmount } = render(
          <EditorJotaiProvider>
            {role === "button" ? (
              <Trans i18nKey={i18nKey} button={(el) => <button>{el}</button>} />
            ) : (
              <Trans
                i18nKey={i18nKey}
                authorName="Example"
                link={(el) => <a href="https://example.com">{el}</a>}
              />
            )}
          </EditorJotaiProvider>,
        );
        expect(getByRole(role, { name: /\S/ })).toBeVisible();
        unmount();
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    },
  );

  it.each([
    ["Try <button>reload now</button>.", "reload now"],
    ["Try to reload.", "reloading the page"],
    ["Try <button> </button>.", "reloading the page"],
    ["Try <button>reload now.", "reloading the page"],
  ])(
    "uses the fallback only when a required component is missing: %s",
    async (translation, label) => {
      const original = arabicLangData.errorSplash.headingMain;
      arabicLangData.errorSplash.headingMain = translation;
      try {
        await act(() =>
          setLanguage({ code: "ar-SA", label: "Arabic", rtl: true }),
        );
        const { getByRole, unmount } = render(
          <EditorJotaiProvider>
            <Trans
              i18nKey="errorSplash.headingMain"
              button={(el) => <button>{el}</button>}
            />
          </EditorJotaiProvider>,
        );
        expect(getByRole("button", { name: label })).toBeVisible();
        unmount();
      } finally {
        arabicLangData.errorSplash.headingMain = original;
        await act(() => setLanguage(defaultLang));
      }
    },
  );

  it("preserves translation keys in the debug language", async () => {
    await act(() => setLanguage({ code: "__test__", label: "test language" }));
    try {
      const { container, queryByRole, unmount } = render(
        <EditorJotaiProvider>
          <Trans
            i18nKey="errorSplash.headingMain"
            button={(el) => <button>{el}</button>}
          />
        </EditorJotaiProvider>,
      );
      expect(container.textContent).toContain("[[errorSplash.headingMain]]");
      expect(queryByRole("button")).toBeNull();
      unmount();
    } finally {
      await act(() => setLanguage(defaultLang));
    }
  });

  it("should translate the the strings correctly", () => {
    //@ts-ignore
    fallbackLangData.transTest = {
      key1: "Hello {{audience}}",
      key2: "Please <link>click the button</link> to continue.",
      key3: "Please <link>click {{location}}</link> to continue.",
      key4: "Please <link>click <bold>{{location}}</bold></link> to continue.",
      key5: "Please <connect-link>click the button</connect-link> to continue.",
    };

    const { getByTestId } = render(
      <EditorJotaiProvider>
        <div data-testid="test1">
          <Trans
            i18nKey={"transTest.key1" as unknown as TranslationKeys}
            audience="world"
          />
        </div>
        <div data-testid="test2">
          <Trans
            i18nKey={"transTest.key2" as unknown as TranslationKeys}
            link={(el) => <a href="https://example.com">{el}</a>}
          />
        </div>
        <div data-testid="test3">
          <Trans
            i18nKey={"transTest.key3" as unknown as TranslationKeys}
            link={(el) => <a href="https://example.com">{el}</a>}
            location="the button"
          />
        </div>
        <div data-testid="test4">
          <Trans
            i18nKey={"transTest.key4" as unknown as TranslationKeys}
            link={(el) => <a href="https://example.com">{el}</a>}
            location="the button"
            bold={(el) => <strong>{el}</strong>}
          />
        </div>
        <div data-testid="test5">
          <Trans
            i18nKey={"transTest.key5" as unknown as TranslationKeys}
            connect-link={(el) => <a href="https://example.com">{el}</a>}
          />
        </div>
      </EditorJotaiProvider>,
    );

    expect(getByTestId("test1").innerHTML).toEqual("Hello world");
    expect(getByTestId("test2").innerHTML).toEqual(
      `Please <a href="https://example.com">click the button</a> to continue.`,
    );
    expect(getByTestId("test3").innerHTML).toEqual(
      `Please <a href="https://example.com">click the button</a> to continue.`,
    );
    expect(getByTestId("test4").innerHTML).toEqual(
      `Please <a href="https://example.com">click <strong>the button</strong></a> to continue.`,
    );
    expect(getByTestId("test5").innerHTML).toEqual(
      `Please <a href="https://example.com">click the button</a> to continue.`,
    );
  });
});
