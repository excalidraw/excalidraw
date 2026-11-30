import clsx from "clsx";

import { getClientColor } from "../../clients";
import { t } from "../../i18n";
import { useExecuteCommand } from "../../headless";
import { Avatar } from "../Avatar";
import { eyeIcon, microphoneIcon, microphoneMutedIcon } from "../icons";

import type { GoToCollaboratorComponentProps } from "../UserList";
import type { Collaborator } from "../../types";

export const CollaboratorControl = ({
  data,
}: {
  data?: GoToCollaboratorComponentProps;
}) => {
  const goToCollaborator = useExecuteCommand<Collaborator>("goToCollaborator");
  const { socketId, collaborator, withName, isBeingFollowed } =
    data as GoToCollaboratorComponentProps;

  const background = getClientColor(socketId, collaborator);

  const statusClassNames = clsx({
    "is-followed": isBeingFollowed,
    "is-current-user": collaborator.isCurrentUser === true,
    "is-speaking": collaborator.isSpeaking,
    "is-in-call": collaborator.isInCall,
    "is-muted": collaborator.isMuted,
  });

  const statusIconJSX = collaborator.isInCall ? (
    collaborator.isSpeaking ? (
      <div
        className="UserList__collaborator-status-icon-speaking-indicator"
        title={t("userList.hint.isSpeaking")}
      >
        <div />
        <div />
        <div />
      </div>
    ) : collaborator.isMuted ? (
      <div
        className="UserList__collaborator-status-icon-microphone-muted"
        title={t("userList.hint.micMuted")}
      >
        {microphoneMutedIcon}
      </div>
    ) : (
      <div title={t("userList.hint.inCall")}>{microphoneIcon}</div>
    )
  ) : null;

  return withName ? (
    <div
      className={`dropdown-menu-item dropdown-menu-item-base UserList__collaborator ${statusClassNames}`}
      style={{ [`--avatar-size` as any]: "1.5rem" }}
      onClick={
        collaborator.isCurrentUser
          ? undefined
          : () => goToCollaborator(collaborator)
      }
    >
      <Avatar
        color={background}
        onClick={() => {}}
        name={collaborator.username || ""}
        src={collaborator.avatarUrl}
        className={statusClassNames}
      />
      <div className="UserList__collaborator-name">{collaborator.username}</div>
      <div className="UserList__collaborator-status-icons" aria-hidden>
        {isBeingFollowed && (
          <div
            className="UserList__collaborator-status-icon-is-followed"
            title={t("userList.hint.followStatus")}
          >
            {eyeIcon}
          </div>
        )}
        {collaborator.isCurrentUser && ` (${t("labels.you")})`}
        {statusIconJSX}
      </div>
    </div>
  ) : (
    <div
      className={`UserList__collaborator UserList__collaborator--avatar-only ${statusClassNames}`}
    >
      <Avatar
        color={background}
        onClick={() => {
          goToCollaborator(collaborator);
        }}
        name={collaborator.username || ""}
        src={collaborator.avatarUrl}
        className={statusClassNames}
      />
      {statusIconJSX && (
        <div className="UserList__collaborator-status-icon">
          {statusIconJSX}
        </div>
      )}
    </div>
  );
};
