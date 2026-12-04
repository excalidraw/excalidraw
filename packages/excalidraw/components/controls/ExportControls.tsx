import { THEME } from "@excalidraw/common";

import type { Theme } from "@excalidraw/element/types";

import { nativeFileSystemSupported } from "../../data/filesystem";
import { t } from "../../i18n";
import { useExecuteCommand, useEditorState } from "../../headless";
import { useApp, useEditorInterface } from "../App.context";
import { CheckboxItem } from "../../ui/CheckboxItem";
import { DarkModeToggle } from "../DarkModeToggle";
import { IconButton } from "../../ui/IconButton";
import { ProjectName } from "../ProjectName";
import { Tooltip } from "../../ui/Tooltip";
import { questionCircle, saveAs } from "../icons";

export const ProjectNameControl = ({
  data,
}: {
  data?: { ignoreFocus?: boolean };
}) => {
  const execute = useExecuteCommand("changeProjectName");
  const app = useApp();
  // re-render with the editor UI, the name is part of its state
  useEditorState();

  return (
    <ProjectName
      label={t("labels.fileTitle")}
      value={app.getName()}
      onChange={(name: string) => execute(name)}
      ignoreFocus={data?.ignoreFocus ?? false}
    />
  );
};

export const ExportBackgroundControl = () => {
  const execute = useExecuteCommand("changeExportBackground");
  const exportBackground = useEditorState((state) => state.exportBackground);

  return (
    <CheckboxItem
      checked={exportBackground}
      onChange={(checked) => execute(checked)}
    >
      {t("imageExportDialog.label.withBackground")}
    </CheckboxItem>
  );
};

export const ExportEmbedSceneControl = () => {
  const execute = useExecuteCommand("changeExportEmbedScene");
  const exportEmbedScene = useEditorState((state) => state.exportEmbedScene);

  return (
    <CheckboxItem
      checked={exportEmbedScene}
      onChange={(checked) => execute(checked)}
    >
      {t("imageExportDialog.label.embedScene")}
      <Tooltip label={t("imageExportDialog.tooltip.embedScene")} long={true}>
        <div className="excalidraw-tooltip-icon">{questionCircle}</div>
      </Tooltip>
    </CheckboxItem>
  );
};

export const SaveFileToDiskControl = () => {
  const execute = useExecuteCommand("saveFileToDisk");
  const isPhone = useEditorInterface().formFactor === "phone";

  return (
    <IconButton
      type="button"
      icon={saveAs}
      title={t("buttons.saveAs")}
      aria-label={t("buttons.saveAs")}
      showAriaLabel={isPhone}
      hidden={!nativeFileSystemSupported}
      onClick={() => execute(null)}
      data-testid="save-as-button"
    />
  );
};

export const ExportWithDarkModeControl = () => {
  const execute = useExecuteCommand("exportWithDarkMode");
  const exportWithDarkMode = useEditorState(
    (state) => state.exportWithDarkMode,
  );

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "flex-end",
        marginTop: "-45px",
        marginBottom: "10px",
      }}
    >
      <DarkModeToggle
        value={exportWithDarkMode ? THEME.DARK : THEME.LIGHT}
        onChange={(theme: Theme) => {
          execute(theme === THEME.DARK);
        }}
        title={t("imageExportDialog.label.darkMode")}
      />
    </div>
  );
};
