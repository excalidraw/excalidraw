import { useLayoutEffect, useRef, useState } from "react";

type Props = {
  suggestion: string;
  joining: boolean;
  onChoose: (name: string | null) => void;
};

/** A room name is visible to other guests. Don't announce a profile name just
 * because someone opened an invite URL or signed in while the tab was open. */
export default function RoomNameDialog({ suggestion, joining, onChoose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(suggestion);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    field.current?.select();
    return () => node.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="holm-room-name"
      aria-label="Choose your room name"
      onCancel={(event) => { event.preventDefault(); onChoose(null); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) onChoose(name.trim()); }}>
        <h2>Choose your room name</h2>
        <p>Other people in this room will see this name. You can use a nickname instead.</p>
        <label>Your name
          <input ref={field} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required autoComplete="off" />
        </label>
        <div>
          <button type="button" onClick={() => onChoose(null)}>Cancel</button>
          <button type="submit" disabled={!name.trim()}>{joining ? "Join room" : "Start session"}</button>
        </div>
      </form>
    </dialog>
  );
}
