import { MIME_TYPES } from "@excalidraw/common";
import { newElementWith } from "@excalidraw/element";

import type { FractionalIndex } from "@excalidraw/element/types";

import { getDefaultAppState } from "../../appState";
import { loadFromBlob } from "../../data/blob";
import { serializeAsJSON } from "../../data/json";
import { API } from "../helpers/api";

describe("loadFromBlob", () => {
  // valid indices, so that restoring doesn't re-index (and bump) them
  const savedRect = {
    ...API.createElement({ type: "rectangle", id: "rect" }),
    index: "a0" as FractionalIndex,
  };
  const savedEllipse = {
    ...API.createElement({ type: "ellipse", id: "ellipse" }),
    index: "a1" as FractionalIndex,
  };

  const savedFile = new Blob(
    [
      serializeAsJSON(
        [savedRect, savedEllipse],
        getDefaultAppState(),
        {},
        "local",
      ),
    ],
    { type: MIME_TYPES.json },
  );

  it("bumps loaded elements above their newer local versions", async () => {
    const localRect = newElementWith(
      newElementWith(savedRect, { strokeColor: "#e03131" }),
      { width: 999 },
    );
    expect(localRect.version).toBeGreaterThan(savedRect.version);

    const { elements } = await loadFromBlob(savedFile, null, [localRect]);

    expect(elements).toEqual([
      expect.objectContaining({
        id: savedRect.id,
        version: localRect.version + 1,
        strokeColor: savedRect.strokeColor,
        width: savedRect.width,
      }),
      // not in the local scene, so left as saved
      expect.objectContaining({
        id: savedEllipse.id,
        version: savedEllipse.version,
        versionNonce: savedEllipse.versionNonce,
      }),
    ]);
    expect(elements[0].versionNonce).not.toBe(localRect.versionNonce);
  });

  it("doesn't bump versions without local elements", async () => {
    const { elements } = await loadFromBlob(savedFile, null, null);

    expect(elements).toEqual([
      expect.objectContaining({
        id: savedRect.id,
        version: savedRect.version,
        versionNonce: savedRect.versionNonce,
      }),
      expect.objectContaining({
        id: savedEllipse.id,
        version: savedEllipse.version,
        versionNonce: savedEllipse.versionNonce,
      }),
    ]);
  });
});
