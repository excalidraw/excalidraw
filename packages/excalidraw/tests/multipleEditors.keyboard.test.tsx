// #7798: the clear-canvas shortcut (CtrlOrCmd+Delete/Backspace) with two
// editors. jsdom covers the routing (which editor's listener runs) and the
// request it makes; real focus is covered by the Chrome end-to-end run.
import { describeClearCanvasShortcutWithTwoEditors } from "./helpers/clearCanvasShortcut.test.helpers";

describeClearCanvasShortcutWithTwoEditors();
