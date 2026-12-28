# Excalidraw Kids

A simple drawing mode for children aged 3 to 6, designed for tablets first. It replaces the normal UI with a few big buttons. The canvas and the saved drawings stay the same.

## How to use it

- **Enter:** main menu → **Kids mode** → **Right-handed** or **Left-handed**. It stays on after a reload.
- **Left-handed:** the tools, undo and "new page" are on the left, and the exit button on the right. Each device remembers the last choice, also for when someone else turns kids mode on in a shared session.
- **Exit:** hold the house button for 2 seconds, so that kids don't leave by accident. A short message explains it for a few seconds each time kids mode starts.

## What kids get

- **Tools:** pen, paintbrush, rectangle, diamond, circle, paint bucket and eraser. Shapes are filled with the picked color.
- **Colors:** 9 colors, always visible. The icons show the picked color.
- **Undo and new page:** "new page" asks first, with pictures instead of text, and can be undone.
- **The page stays in place:** no scrolling or zooming. Only one finger draws at a time, so a resting hand is ignored.
- **No hidden actions:** shortcuts (except undo), right-click, copy and paste, file drop and links are turned off.
- **No selection tool:** drawings can't be moved by accident.
- **Light theme only:** dark mode changes how colors look, so drawings wouldn't match the buttons.

## Shared sessions

- Turning kids mode on turns it on for everyone in the session, and for anyone who joins later.
- Leaving it only affects your own screen, so a parent can go back to the normal UI while the child keeps drawing.
- If someone else turned it on, it ends when you leave the shared board. If you turned it on, it stays on.
- Everyone sees the same page, scaled to fit their screen.
- Start the session in normal mode, then turn kids mode on.

## How it works

Kids mode is part of the app (`excalidraw-app/kids-mode/`), not the library. It uses two existing `<Excalidraw>` props:

- `ui={false}` hides the default UI.
- `activeTool` locks the editor to the tool the child picked.

| File | Purpose |
| --- | --- |
| `kidsModeConfig.ts` | Tools, colors and drawing style. Start here to change them. |
| `useKidsMode.ts` | Enters, exits and remembers the mode. Restores the old style. |
| `KidsModeUI.tsx` | The toolbar and the exit button. |
| `KidsModeIcons.tsx` | The icons, painted in the picked color. |
| `KidsModePageActions.tsx` | Undo, "new page" and its confirmation. |
| `useKidsModeInputLock.ts` | Blocks shortcuts, right-click, paste and file drop. |
| `useKidsModePageLock.ts` | Blocks extra fingers, scrolling and zooming. |
| `useKidsModePageFit.ts` | Fits the page to the screen, also when it's turned. |
| `kidsModeSession.ts` | What is shared in a session. Sent by `collab/Portal.tsx`. |

`excalidraw-app/App.tsx` connects it all. The tests are `kidsMode.test.tsx` and `kidsModeCollab.test.tsx` in `excalidraw-app/tests/`.

## Progress

> Temporary: remove this section when the feature is finished.

- [x] Kids mode switch and hold to exit
- [x] Big toolbar with tools and colors
- [x] Undo and "new page" buttons
- [x] Lock two-finger move and zoom
- [x] Block other shortcuts, right-click, paste, file drop and links
- [x] Childlike icons, colors and animations
- [x] Same mode for everyone in a shared session
- [x] Try a shared session with the real server
- [ ] Test on a real tablet, including finger drawing after using a stylus

## Future

- Add stickers (https://libraries.excalidraw.com/)
