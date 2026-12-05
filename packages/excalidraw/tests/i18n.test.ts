import { defaultLang, setLanguage, t } from "../i18n";

// Polish has "one", "few", "many" and "other" plural categories. Only
// `removeItemsFromsLibrary` gets plural variants here, so the other keys
// exercise the fallback to a locale's plain (non-plural) key.
// (`setLanguage` reads keys off the JSON module namespace, so expose them as
// named exports as well as `default`)
vi.mock("../locales/pl-PL.json", () => {
  const data = {
    alerts: {
      removeItemsFromsLibrary: "PL plain {{count}}",
      removeItemsFromsLibrary_one: "PL one {{count}}",
      removeItemsFromsLibrary_few: "PL few {{count}}",
      removeItemsFromsLibrary_many: "PL many {{count}}",
      confirmAddLibrary: "PL plain {{numShapes}}",
    },
    // present but without `saveLibNames`, to test fallback to English
    buttons: {},
  };
  return { ...data, default: data };
});

describe("i18n t() plurals", () => {
  afterEach(async () => {
    await setLanguage(defaultLang);
  });

  describe("English", () => {
    beforeEach(async () => {
      await setLanguage(defaultLang);
    });

    it("uses the _one variant for a count of 1", () => {
      expect(t("alerts.removeItemsFromsLibrary", { count: 1 })).toBe(
        "Delete 1 item from library?",
      );
    });

    it("falls back to the plain key for the 'other' category", () => {
      expect(t("alerts.removeItemsFromsLibrary", { count: 0 })).toBe(
        "Delete 0 items from library?",
      );
      expect(t("alerts.removeItemsFromsLibrary", { count: 5 })).toBe(
        "Delete 5 items from library?",
      );
    });

    it("selects plural forms by `count` while interpolating other params", () => {
      expect(t("alerts.confirmAddLibrary", { count: 1, numShapes: 1 })).toBe(
        "This will add 1 shape to your library. Are you sure?",
      );
      expect(t("alerts.confirmAddLibrary", { count: 3, numShapes: 3 })).toBe(
        "This will add 3 shapes to your library. Are you sure?",
      );
    });

    it("ignores plural variants when no numeric count is passed", () => {
      expect(t("buttons.saveLibNames")).toBe("Save names and exit");
      expect(t("buttons.saveLibNames", { count: "1" })).toBe(
        "Save names and exit",
      );
      expect(t("buttons.saveLibNames", { count: 1 })).toBe(
        "Save name and exit",
      );
    });

    it("doesn't affect keys without plural variants", () => {
      expect(t("buttons.cancel", { count: 1 })).toBe("Cancel");
    });
  });

  describe("other locales", () => {
    it("uses the locale's own plural rules", async () => {
      await setLanguage({ code: "pl-PL", label: "Polski" });
      expect(t("alerts.removeItemsFromsLibrary", { count: 1 })).toBe(
        "PL one 1",
      );
      expect(t("alerts.removeItemsFromsLibrary", { count: 3 })).toBe(
        "PL few 3",
      );
      expect(t("alerts.removeItemsFromsLibrary", { count: 5 })).toBe(
        "PL many 5",
      );
      // 1.5 is "other" in Polish -> no _other variant, so plain key
      expect(t("alerts.removeItemsFromsLibrary", { count: 1.5 })).toBe(
        "PL plain 1.5",
      );
    });

    it("prefers the locale's plain key over English plural variants", async () => {
      await setLanguage({ code: "pl-PL", label: "Polski" });
      expect(t("alerts.confirmAddLibrary", { count: 1, numShapes: 1 })).toBe(
        "PL plain 1",
      );
    });

    it("falls back to English plural variants for missing keys", async () => {
      await setLanguage({ code: "pl-PL", label: "Polski" });
      expect(t("buttons.saveLibNames", { count: 1 })).toBe(
        "Save name and exit",
      );
    });

    it("doesn't throw for language codes unsupported by Intl.PluralRules", async () => {
      const lang = { code: "pl-PL", label: "Polski" };
      await setLanguage(lang);
      // simulate an invalid code while keeping the mocked Polish data loaded
      lang.code = "not a valid tag!";
      expect(t("alerts.removeItemsFromsLibrary", { count: 1 })).toBe(
        "PL plain 1",
      );
    });

    it("keeps the test language output unchanged", async () => {
      await setLanguage({ code: "__test__", label: "test language" });
      expect(t("alerts.removeItemsFromsLibrary", { count: 1 })).toBe(
        '\u{202a}[[alerts.removeItemsFromsLibrary("count":1)]]\u{202c}',
      );
    });
  });
});
