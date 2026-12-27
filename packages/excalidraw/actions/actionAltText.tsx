import { useEffect, useRef, useState } from "react";

import { isImageElement, newElementWith } from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawImageElement,
} from "@excalidraw/element/types";

import { t } from "../i18n";

import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

/** the selected image, if a single image is all that's selected */
export const getSelectedImage = (
  appState: Pick<AppState, "selectedElementIds">,
  app: AppClassProperties,
): ExcalidrawImageElement | null => {
  const selected = app.scene.getSelectedElements({
    selectedElementIds: appState.selectedElementIds,
  });
  return selected.length === 1 && isImageElement(selected[0])
    ? selected[0]
    : null;
};

/** the image with its alt text set, or cleared when it's blank */
export const setImageAltText = (
  image: ExcalidrawImageElement,
  altText: string,
): ExcalidrawImageElement => {
  const trimmed = altText.trim();
  return newElementWith(
    image,
    { altText: trimmed ? trimmed : undefined },
    // `undefined` reads as "no change" there, so clearing has to be forced
    !trimmed && image.altText !== undefined,
  );
};

const AltTextField = ({
  image,
  onCommit,
}: {
  image: ExcalidrawImageElement;
  onCommit: (altText: string) => void;
}) => {
  const [value, setValue] = useState(image.altText ?? "");
  // set by Escape, so that the blur that follows doesn't save
  const cancelledRef = useRef(false);

  // another image selected, or the text changed by undo
  useEffect(() => {
    setValue(image.altText ?? "");
  }, [image.id, image.altText]);

  const commit = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    if (value.trim() !== (image.altText ?? "")) {
      onCommit(value);
    }
  };

  return (
    <fieldset className="alt-text-field">
      <legend>{t("labels.altText")}</legend>
      <textarea
        className="alt-text-field__input"
        value={value}
        rows={3}
        maxLength={1000}
        placeholder={t("labels.altTextPlaceholder")}
        aria-label={t("labels.altText")}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          // Enter saves (Shift+Enter for a new line); Escape undoes typing
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            // blurring saves (saving here as well would add a second
            // undo step, as the panel hasn't re-rendered yet)
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            cancelledRef.current = true;
            setValue(image.altText ?? "");
            event.currentTarget.blur();
          }
        }}
      />
      <div className="alt-text-field__hint">{t("labels.altTextHint")}</div>
    </fieldset>
  );
};

export const actionChangeAltText = register<string>({
  name: "changeAltText",
  label: "labels.altText",
  trackEvent: false,
  viewMode: false,
  predicate: (elements, appState, _, app) => !!getSelectedImage(appState, app),
  perform: (elements, appState, altText, app) => {
    const image = getSelectedImage(appState, app);
    if (!image || typeof altText !== "string") {
      return false;
    }
    return {
      elements: elements.map((element: ExcalidrawElement) =>
        element.id === image.id ? setImageAltText(image, altText) : element,
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
  PanelComponent: ({ appState, updateData, app }) => {
    const image = getSelectedImage(appState, app);
    return image ? (
      <AltTextField image={image} onCommit={(value) => updateData(value)} />
    ) : null;
  },
});
