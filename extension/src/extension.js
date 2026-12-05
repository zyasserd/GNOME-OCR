// Screen Text: a keybinding (default Super+C) freezes the screen and lets you copy
// any text on it. See session.js for how it's used.
//
// Modules:
//   session.js     one use: frozen screen, input, selection, copy
//   ocr.js         capturing the screen and running the OCR helper
//   layout.js      the recognised words and geometry queries (no GNOME imports)
//   entities.js    links, emails and QR code contents (no GNOME imports)
//   highlights.js  what's drawn over the frozen screen
//   qrChip.js      the chip on a QR code: what it holds, Open / Copy
//   hintBar.js     the hint bar at the bottom
//   config.js      paths filled in at build time

import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {removeFadingOverlays, ScreenTextSession} from './session.js';

const KEYBINDING = 'show-screen-text';  // in the extension's GSettings schema

export default class ScreenTextExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        Main.wm.addKeybinding(
            KEYBINDING, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._toggle());
    }

    disable() {
        Main.wm.removeKeybinding(KEYBINDING);
        this._session?.close();
        this._session = null;
        removeFadingOverlays();  // nothing of ours stays on screen
        this._settings = null;
    }

    _toggle() {
        if (this._session) {
            this._session.close();
            return;
        }
        const logger = this.getLogger();
        const session = new ScreenTextSession({
            logger,
            onClosed: () => {
                if (this._session === session)
                    this._session = null;
            },
        });
        this._session = session;
        session.open().catch(e => {
            logger.error(`failed to open: ${e.message}`);
            session.close();
        });
    }
}
