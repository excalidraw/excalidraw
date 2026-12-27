import { getDefaultAppState } from "../../appState";
import { serializeAsJSON } from "../../data/json";
import { restoreAppState } from "../../data/restore";

const saved = (appState: Partial<ReturnType<typeof getDefaultAppState>>) =>
  JSON.parse(
    serializeAsJSON([], { ...getDefaultAppState(), ...appState }, {}, "local"),
  ).appState;

describe("watermark choice saved in exported files", () => {
  it("saves the on/off choice and the Corner/Center style", () => {
    expect(
      saved({ exportWithAttribution: true, exportAttributionStyle: "center" }),
    ).toMatchObject({
      exportWithAttribution: true,
      exportAttributionStyle: "center",
    });
    expect(
      saved({ exportWithAttribution: false, exportAttributionStyle: "corner" }),
    ).toMatchObject({
      exportWithAttribution: false,
      exportAttributionStyle: "corner",
    });
  });

  it("keeps the strength and link settings out of the file", () => {
    const appState = saved({ exportWithAttribution: true });
    expect(appState).not.toHaveProperty("exportAttributionStrength");
    expect(appState).not.toHaveProperty("exportAttributionLink");
  });

  it("a reopened file brings back its own choice", () => {
    const restored = restoreAppState(
      saved({ exportWithAttribution: false, exportAttributionStyle: "center" }),
      { exportWithAttribution: true, exportAttributionStyle: "corner" },
    );
    expect(restored.exportWithAttribution).toBe(false);
    expect(restored.exportAttributionStyle).toBe("center");
  });

  it("an older file without the choice keeps the browser's setting", () => {
    const restored = restoreAppState(
      { viewBackgroundColor: "#ffffff" },
      { exportWithAttribution: true, exportAttributionStyle: "center" },
    );
    expect(restored.exportWithAttribution).toBe(true);
    expect(restored.exportAttributionStyle).toBe("center");
  });

  it("is not sent with shareable links", () => {
    const appState = JSON.parse(
      serializeAsJSON(
        [],
        { ...getDefaultAppState(), exportWithAttribution: true },
        {},
        "database",
      ),
    ).appState;
    expect(appState).not.toHaveProperty("exportWithAttribution");
    expect(appState).not.toHaveProperty("exportAttributionStyle");
  });
});
