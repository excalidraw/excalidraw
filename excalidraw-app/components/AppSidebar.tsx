import {
  DefaultSidebar,
  Sidebar,
  useExcalidrawAPI,
} from "@excalidraw/excalidraw";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import {
  DuplicateIcon,
  LoadIcon,
  PlusIcon,
  TrashIcon,
  downloadIcon,
  messageCircleIcon,
  pencilIcon,
  presentationIcon,
  searchIcon,
} from "@excalidraw/excalidraw/components/icons";
import { TextField } from "@excalidraw/excalidraw/components/TextField";
import { useUIAppState } from "@excalidraw/excalidraw/context/ui-appState";
import { useRef, useState } from "react";

import { useAtomValue } from "../app-jotai";
import { isCollaboratingAtom } from "../collab/Collab";
import {
  BoardStorage,
  activeBoardIdAtom,
  boardsListAtom,
} from "../data/BoardStorage";

import { CommentsPanel } from "./Comments";
import { PresentationPanel } from "./Presentation";

import "./AppSidebar.scss";

const boardsFolderIcon = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ width: 18, height: 18 }}
  >
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

export const BoardsTopBarButton = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const boards = useAtomValue(boardsListAtom);
  const activeBoardId = useAtomValue(activeBoardIdAtom);
  const activeBoard = boards.find((b) => b.id === activeBoardId);
  const isCollaborating = useAtomValue(isCollaboratingAtom);

  if (!excalidrawAPI) {
    return null;
  }

  return (
    <div className="boards-topbar-group">
      <button
        type="button"
        className="boards-topbar-btn"
        title="Mở danh sách bản vẽ (Lưu trữ vô hạn trên IndexedDB)"
        onClick={() =>
          excalidrawAPI.toggleSidebar({ name: "default", tab: "boards" })
        }
      >
        {boardsFolderIcon}
        <span className="boards-topbar-name">
          {activeBoard?.name || "Bản vẽ 1"}
        </span>
        <span className="boards-topbar-badge">{boards.length}</span>
      </button>
      <button
        type="button"
        className="boards-topbar-add-btn"
        title={
          isCollaborating ? "Dừng cộng tác để tạo bản vẽ mới" : "Tạo bản vẽ mới"
        }
        disabled={isCollaborating || !boards.length}
        onClick={() => BoardStorage.createBoard(excalidrawAPI)}
      >
        {PlusIcon}
      </button>
    </div>
  );
};

export const AppSidebar = () => {
  const { openSidebar } = useUIAppState();
  const excalidrawAPI = useExcalidrawAPI();
  const boards = useAtomValue(boardsListAtom);
  const activeBoardId = useAtomValue(activeBoardIdAtom);

  const isCollaborating = useAtomValue(isCollaboratingAtom);

  const [searchQuery, setSearchQuery] = useState("");
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredBoards = boards.filter((b) =>
    b.name.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  const handleCommitRename = async (boardId: string) => {
    if (editingName.trim()) {
      await BoardStorage.renameBoard(boardId, editingName, excalidrawAPI);
    }
    setEditingBoardId(null);
  };

  return (
    <DefaultSidebar>
      <DefaultSidebar.TabTriggers>
        <Sidebar.TabTrigger
          tab="boards"
          title="Danh sách bản vẽ (Không giới hạn)"
          style={{ opacity: openSidebar?.tab === "boards" ? 1 : 0.4 }}
        >
          {boardsFolderIcon}
        </Sidebar.TabTrigger>
        <Sidebar.TabTrigger
          tab="comments"
          title="Bình luận"
          style={{ opacity: openSidebar?.tab === "comments" ? 1 : 0.4 }}
        >
          {messageCircleIcon}
        </Sidebar.TabTrigger>
        <Sidebar.TabTrigger
          tab="presentation"
          title="Trình chiếu"
          style={{ opacity: openSidebar?.tab === "presentation" ? 1 : 0.4 }}
        >
          {presentationIcon}
        </Sidebar.TabTrigger>
      </DefaultSidebar.TabTriggers>

      <Sidebar.Tab tab="boards">
        <div className="boards-sidebar-container">
          <div className="boards-sidebar-header">
            <div className="boards-sidebar-title-row">
              <h3>Quản lý bản vẽ ({boards.length})</h3>
              <span className="boards-unlimited-tag">IndexedDB Vô hạn</span>
            </div>
            <div className="boards-sidebar-actions">
              <FilledButton
                label="Bản vẽ mới"
                icon={PlusIcon}
                disabled={isCollaborating || !boards.length}
                onClick={() =>
                  excalidrawAPI && BoardStorage.createBoard(excalidrawAPI)
                }
              />
              <FilledButton
                label="Nhập file"
                icon={LoadIcon}
                variant="outlined"
                disabled={isCollaborating || !boards.length}
                onClick={() => fileInputRef.current?.click()}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".excalidraw,.json,.png,.svg"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length && excalidrawAPI) {
                    BoardStorage.importFilesAsBoards(
                      e.target.files,
                      excalidrawAPI,
                    );
                    e.target.value = "";
                  }
                }}
              />
            </div>
            {isCollaborating && (
              <div className="boards-collab-notice" role="status">
                Đang cộng tác. Dừng phiên cộng tác để chuyển hoặc tạo bản vẽ.
              </div>
            )}
            <TextField
              type="search"
              className="boards-search"
              icon={searchIcon}
              placeholder="Tìm kiếm bản vẽ..."
              fullWidth
              value={searchQuery}
              onChange={setSearchQuery}
            />
          </div>

          <div className="boards-list">
            {filteredBoards.length === 0 ? (
              <div className="boards-empty">
                Không tìm thấy bản vẽ nào phù hợp.
              </div>
            ) : (
              filteredBoards.map((board) => {
                const isActive = board.id === activeBoardId;
                const isEditing = editingBoardId === board.id;

                return (
                  <div
                    key={board.id}
                    className={`board-card ${
                      isActive ? "board-card--active" : ""
                    } ${isCollaborating ? "board-card--locked" : ""}`}
                    onClick={() => {
                      if (!isEditing && excalidrawAPI) {
                        BoardStorage.switchBoard(board.id, excalidrawAPI);
                      }
                    }}
                  >
                    <div className="board-card-main">
                      {isEditing ? (
                        <input
                          type="text"
                          className="board-rename-input"
                          value={editingName}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setEditingName(e.target.value)}
                          onBlur={() => handleCommitRename(board.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              handleCommitRename(board.id);
                            } else if (e.key === "Escape") {
                              setEditingBoardId(null);
                            }
                          }}
                        />
                      ) : (
                        <div className="board-card-title-row">
                          <span className="board-card-name">{board.name}</span>
                        </div>
                      )}
                    </div>

                    <div
                      className="board-card-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="board-icon-btn"
                        title="Đổi tên"
                        onClick={() => {
                          setEditingBoardId(board.id);
                          setEditingName(board.name);
                        }}
                      >
                        {pencilIcon}
                      </button>
                      <button
                        type="button"
                        className="board-icon-btn"
                        title="Nhân bản"
                        disabled={isCollaborating}
                        onClick={() =>
                          excalidrawAPI &&
                          BoardStorage.duplicateBoard(board.id, excalidrawAPI)
                        }
                      >
                        {DuplicateIcon}
                      </button>
                      <button
                        type="button"
                        className="board-icon-btn"
                        title="Tải về file .excalidraw"
                        disabled={isCollaborating && isActive}
                        onClick={() =>
                          excalidrawAPI &&
                          BoardStorage.exportBoardToFile(
                            board.id,
                            excalidrawAPI,
                          )
                        }
                      >
                        {downloadIcon}
                      </button>
                      <button
                        type="button"
                        className="board-icon-btn board-icon-btn--danger"
                        title="Xóa bản vẽ"
                        disabled={isCollaborating && isActive}
                        onClick={() => {
                          if (!excalidrawAPI) {
                            return;
                          }
                          if (
                            board.elementCount === 0 ||
                            window.confirm(
                              `Bạn có chắc muốn xóa "${board.name}" (${board.elementCount} hình khối)?`,
                            )
                          ) {
                            BoardStorage.deleteBoard(board.id, excalidrawAPI);
                          }
                        }}
                      >
                        {TrashIcon}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </Sidebar.Tab>

      <Sidebar.Tab tab="comments">
        <CommentsPanel />
      </Sidebar.Tab>
      <Sidebar.Tab tab="presentation">
        <PresentationPanel />
      </Sidebar.Tab>
    </DefaultSidebar>
  );
};
