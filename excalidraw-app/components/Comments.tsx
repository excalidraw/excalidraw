import {
  useExcalidrawAPI,
  useExcalidrawStateValue,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import { PlusIcon } from "@excalidraw/excalidraw/components/icons";
import { KEYS, randomId } from "@excalidraw/common";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { appJotaiStore, atom, useAtom, useAtomValue } from "../app-jotai";
import { isCollaboratingAtom } from "../collab/Collab";
import {
  boardCommentsAtom,
  getBoardComments,
  updateBoardComments,
} from "../data/BoardComments";
import { activeBoardIdAtom } from "../data/BoardStorage";

import "./Comments.scss";

import type { BoardComment } from "../data/BoardComments";

const isPlacingAtom = atom(false);
/** the comment whose card is open; a draft isn't saved until submitted */
const openCommentAtom = atom<BoardComment | null>(null);

const useSaveComments = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const { boardId } = useAtomValue(boardCommentsAtom);

  /** resolves to whether it was saved */
  return async (
    updater: (comments: readonly BoardComment[]) => readonly BoardComment[],
  ) => {
    if (!boardId) {
      return false;
    }
    try {
      await updateBoardComments(boardId, updater);
      return true;
    } catch (error) {
      console.error("Failed to save comments", error);
      excalidrawAPI?.setToast({ message: "Không lưu được bình luận." });
      return false;
    }
  };
};

export const CommentsPanel = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const { comments } = useAtomValue(boardCommentsAtom);
  const isCollaborating = useAtomValue(isCollaboratingAtom);
  const [isPlacing, setIsPlacing] = useAtom(isPlacingAtom);
  const [openComment, setOpenComment] = useAtom(openCommentAtom);

  if (isCollaborating) {
    return (
      <div className="comments-panel">
        <p role="status">
          Bình luận chỉ lưu trên máy này nên tạm ẩn khi đang cộng tác.
        </p>
      </div>
    );
  }

  const sorted = [...comments].sort(
    (a, b) =>
      Number(a.resolved) - Number(b.resolved) || b.createdAt - a.createdAt,
  );

  return (
    <div className="comments-panel">
      <h3>Bình luận ({comments.filter((c) => !c.resolved).length})</h3>
      <FilledButton
        label={isPlacing ? "Hủy" : "Thêm bình luận"}
        icon={isPlacing ? undefined : PlusIcon}
        variant={isPlacing ? "outlined" : "filled"}
        onClick={() => {
          setOpenComment(null);
          setIsPlacing(!isPlacing);
        }}
      />
      {isPlacing && <p role="status">Bấm vào vị trí cần ghim trên bản vẽ.</p>}
      {!comments.length && !isPlacing && (
        <p>Chưa có bình luận nào. Bình luận được lưu trên máy này.</p>
      )}
      <ul>
        {sorted.map((comment) => (
          <li key={comment.id}>
            <button
              type="button"
              className={clsx({
                "is-resolved": comment.resolved,
                "is-open": openComment?.id === comment.id,
              })}
              onClick={() => {
                setIsPlacing(false);
                setOpenComment(comment);
                excalidrawAPI?.setViewport({
                  target: { x: comment.x, y: comment.y },
                  fit: "none",
                  animation: true,
                });
              }}
            >
              <span>{comment.text}</span>
              <small>
                {comment.resolved && "Đã xong · "}
                {new Date(comment.createdAt).toLocaleString("vi-VN", {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** pins on the canvas, and the card of the open comment */
export const CommentsLayer = () => {
  const boardId = useAtomValue(activeBoardIdAtom);
  const isCollaborating = useAtomValue(isCollaboratingAtom);
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    appJotaiStore.set(isPlacingAtom, false);
    appJotaiStore.set(openCommentAtom, null);
    appJotaiStore.set(boardCommentsAtom, { boardId, comments: [] });
    if (!boardId) {
      return;
    }

    const load = async () => {
      try {
        const comments = await getBoardComments(boardId);
        if (appJotaiStore.get(boardCommentsAtom).boardId === boardId) {
          appJotaiStore.set(boardCommentsAtom, { boardId, comments });
        }
      } catch (error) {
        console.error("Failed to load comments", error);
      }
    };
    load();

    // pick up changes made in other tabs
    const ownerWindow = layerRef.current!.ownerDocument.defaultView!;
    ownerWindow.addEventListener("focus", load);
    return () => ownerWindow.removeEventListener("focus", load);
  }, [boardId]);

  return (
    <div ref={layerRef} className="comments-layer">
      {/* the canvas shows the room's scene, not the board */}
      {!isCollaborating && <CommentPins />}
    </div>
  );
};

const CommentPins = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const viewport = useExcalidrawStateValue(["scrollX", "scrollY", "zoom"]);
  const { comments } = useAtomValue(boardCommentsAtom);
  const [isPlacing, setIsPlacing] = useAtom(isPlacingAtom);
  const [openComment, setOpenComment] = useAtom(openCommentAtom);
  const placingRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isPlacing) {
      return;
    }
    const ownerWindow = placingRef.current!.ownerDocument.defaultView!;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === KEYS.ESCAPE) {
        // otherwise it'd close the sidebar as well
        event.stopPropagation();
        setIsPlacing(false);
      }
    };
    ownerWindow.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      ownerWindow.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [isPlacing, setIsPlacing]);

  if (!excalidrawAPI || !viewport) {
    return null;
  }

  const toPosition = ({ x, y }: { x: number; y: number }) => ({
    left: (x + viewport.scrollX) * viewport.zoom.value,
    top: (y + viewport.scrollY) * viewport.zoom.value,
  });

  const isDraft =
    !!openComment && !comments.some(({ id }) => id === openComment.id);
  const pins = comments.filter(
    ({ id, resolved }) => !resolved || id === openComment?.id,
  );

  return (
    <>
      {(isDraft ? [...pins, openComment] : pins).map((comment) => (
        <button
          key={comment.id}
          type="button"
          className={clsx("comment-pin", {
            "is-open": openComment?.id === comment.id,
          })}
          style={toPosition(comment)}
          title={comment.text || "Bình luận mới"}
          data-prevent-outside-click
          onClick={() =>
            setOpenComment(openComment?.id === comment.id ? null : comment)
          }
        />
      ))}
      {isPlacing && (
        <div
          ref={placingRef}
          className="comments-placing"
          data-prevent-outside-click
          onClick={(event) => {
            const { x, y } = viewportCoordsToSceneCoords(
              event,
              excalidrawAPI.getAppState(),
            );
            setIsPlacing(false);
            setOpenComment({
              id: randomId(),
              x,
              y,
              text: "",
              createdAt: Date.now(),
              resolved: false,
            });
          }}
        />
      )}
      {openComment && (
        <CommentCard
          key={openComment.id}
          comment={openComment}
          isDraft={isDraft}
          position={toPosition(openComment)}
          onClose={() => setOpenComment(null)}
        />
      )}
    </>
  );
};

const CommentCard = ({
  comment,
  isDraft,
  position,
  onClose,
}: {
  comment: BoardComment;
  isDraft: boolean;
  position: { left: number; top: number };
  onClose: () => void;
}) => {
  const saveComments = useSaveComments();
  const [text, setText] = useState(comment.text);

  // the card stays open if saving fails, so that the text isn't lost
  const save = async (changes?: Partial<BoardComment>) => {
    const next = { ...comment, text: text.trim(), ...changes };
    if (!next.text) {
      return;
    }
    const isSaved = await saveComments((comments) =>
      isDraft
        ? [...comments, next]
        : comments.map((c) => (c.id === comment.id ? next : c)),
    );
    if (isSaved) {
      onClose();
    }
  };

  return (
    <div
      className="comment-card"
      role="dialog"
      aria-label="Bình luận"
      // kept within the viewport, see the card's size in the stylesheet
      style={{
        left: `clamp(0.5rem, ${position.left}px, calc(100% - 17.5rem))`,
        top: `clamp(0.5rem, ${position.top + 8}px, calc(100% - 11rem))`,
      }}
      data-prevent-outside-click
      onKeyDown={(event) => {
        // keep the keys from the editor & sidebar
        event.stopPropagation();
        if (event.key === KEYS.ESCAPE) {
          onClose();
        } else if (event.key === KEYS.ENTER && event[KEYS.CTRL_OR_CMD]) {
          save();
        }
      }}
    >
      <textarea
        autoFocus
        aria-label="Nội dung bình luận"
        placeholder="Viết bình luận..."
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="comment-card__actions">
        {!isDraft && (
          <>
            <button
              type="button"
              onClick={() => save({ resolved: !comment.resolved })}
            >
              {comment.resolved ? "Mở lại" : "Đã xong"}
            </button>
            <button
              type="button"
              className="comment-card__delete"
              onClick={async (event) => {
                const ownerWindow =
                  event.currentTarget.ownerDocument.defaultView!;
                if (
                  ownerWindow.confirm("Xóa bình luận này?") &&
                  (await saveComments((comments) =>
                    comments.filter((c) => c.id !== comment.id),
                  ))
                ) {
                  onClose();
                }
              }}
            >
              Xóa
            </button>
          </>
        )}
        <button type="button" onClick={onClose}>
          Đóng
        </button>
        <button
          type="button"
          className="comment-card__save"
          disabled={!text.trim()}
          onClick={() => save()}
        >
          Lưu
        </button>
      </div>
    </div>
  );
};
