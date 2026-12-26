# Excalidraw Kids

A simple drawing mode for children aged 3 to 6, designed for tablets first. It replaces the normal UI with a few big buttons. The canvas and the saved drawings stay the same.

## How to use it

- **Enter:** main menu → **Kids mode**. It stays on after a reload.
- **Exit:** hold the ✕ button for 3 seconds, so that kids don't leave by accident.

## What kids get

- **Tools:** crayon, rectangle, circle, paint bucket and eraser.
- **Colors:** 8 colors, always visible.
- **Undo and new page:** "new page" asks first, with pictures instead of text, and can be undone.
- **The page stays in place:** no scrolling or zooming. Only one finger draws at a time, so a resting hand is ignored.
- **No selection tool:** drawings can't be moved by accident.
- **Light theme only:** dark mode changes how colors look, so drawings wouldn't match the buttons.

## How it works

Kids mode is part of the app (`excalidraw-app/kids/`), not the library. It uses two existing `<Excalidraw>` props:

- `ui={false}` hides the default UI.
- `activeTool` locks the editor to the tool the child picked.

| File | Purpose |
| --- | --- |
| `kidsConfig.ts` | Tools, colors and drawing style. Start here to change them. |
| `useKidsMode.ts` | Enters, exits and remembers the mode. Restores the old style. |
| `KidsUI.tsx` | The toolbar and the exit button. |
| `KidsPageActions.tsx` | Undo, "new page" and its confirmation. |
| `useKidsPageLock.ts` | Blocks extra fingers, scrolling and zooming. |

`excalidraw-app/App.tsx` connects it all. The tests are in `excalidraw-app/tests/kidsMode.test.tsx`.

## Progress

> Temporary: remove this section when the feature is finished.

- [x] Kids mode switch and hold to exit
- [x] Big toolbar with tools and colors
- [x] Undo and "new page" buttons
- [x] Lock two-finger move and zoom
- [ ] Block other shortcuts, right-click, paste and file drop
- [ ] Childlike icons, colors and animations
- [ ] Shared family sessions
- [ ] Test on a real tablet, including finger drawing after using a stylus
