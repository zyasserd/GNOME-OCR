// One use of the keybinding: freeze the screen, recognise it, select, copy, close.
//
// Words light up as they're recognised, and can be selected straight away.
// The fast path is a single gesture: drag across text, let go, it's copied (the
// overlay fades out and GNOME's OSD confirms with a preview).
//
// - drag over text         select in reading order (the hint bar previews what's copied)
// - drag from empty space  select everything inside the box (Alt+drag forces a box);
//                          a box with no text in it is read again, more thoroughly
// - Ctrl+drag              read the area in the box again, then copy it
// - double / triple / quadruple click   word / row / paragraph
// - Ctrl+click a link      open it (links and emails are underlined)
// - QR codes               a chip on each: what it holds, Open / Copy
// - hold Shift             collect several pieces; Enter copies them all
// - Ctrl+A                 select everything;  Enter / Ctrl+C copies (everything
//                          if nothing is selected)
// - Esc / right click / the keybinding again   close without copying
//
// Gestures finished before the reading is done are replayed once it is.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {linkOf, shorten} from './entities.js';
import {HintBar} from './hintBar.js';
import {Highlights} from './highlights.js';
import {rectBetween, TextLayout} from './layout.js';
import {captureStage, Recogniser} from './ocr.js';
import {QrChip} from './qrChip.js';

const DRAG_THRESHOLD = 4;
const HIT_SLOP = 6;              // a press this close to a word starts a text selection
const MIN_REGION = 8;            // px; smaller boxes aren't worth reading again
const NOTICE_MS = 1500;          // "No text found" etc. stay this long
const DIM_IN_MS = 180;
const FADE_OUT_MS = 140;
const PREVIEW_LENGTH = 40;

function doubleClickTime() {
    try {
        return global.stage.get_context().get_settings().double_click_time;
    } catch {
        return 400;
    }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Overlays of closed sessions, still fading out. A new session removes them before
// taking its screenshot, or they'd be in it (on top of what's to be read).
const fading = new Set();

/** Remove what's left of closed sessions right away. */
export function removeFadingOverlays() {
    for (const overlay of fading)
        overlay.destroy();
    fading.clear();
}

export class ScreenTextSession {
    /**
     * @param {object} params
     * @param {Console} params.logger
     * @param {() => void} params.onClosed
     */
    constructor({logger, onClosed}) {
        this._logger = logger;
        this._onClosed = onClosed;
        this._closed = false;
        this._cancellable = new Gio.Cancellable();
        this._layout = new TextLayout();
        this._reading = true;        // the whole-screen pass is still running
        this._busy = false;          // a region is being read again: input waits
        /** @type {import('./layout.js').Word[]} */
        this._selection = [];
        this._hovered = null;        // the word under the pointer
        this._drag = null;
        this._clicks = {time: 0, x: 0, y: 0, count: 0, base: []};
        this._pending = null;        // () => void: a gesture to finish once reading is done
        this._finishId = 0;
        this._noticeId = 0;
    }

    async open() {
        Main.osdWindowManager.hideAll();  // a "Copied" bubble from last time
        removeFadingOverlays();
        const frame = await captureStage();
        if (this._closed)
            return;

        Main.layoutManager.emit('system-modal-opened');  // closes menus (already in the frame)
        this._monitorIndex = global.display.get_current_monitor();
        this._buildUi(frame.content);

        // GNOME 51: pushModal() returns a bare Clutter.Grab (no get_seat_state())
        this._grab = Main.pushModal(this._overlay, {actionMode: Shell.ActionMode.POPUP});
        this._overlay.grab_key_focus();
        this._overlay.set_cursor_type(Clutter.CursorType.PROGRESS);
        this._dim.ease({opacity: 255, duration: DIM_IN_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});

        try {
            this._recogniser = await Recogniser.create(frame);
            await this._recogniser.readScreen(item => this._onItem(item), this._cancellable);
        } catch (e) {
            if (this._closed)
                return;  // cancelled by closing
            this._logger.error(`text recognition failed: ${e.message}`);
            this._reading = false;
            this._notice('Couldn’t read the text', () => this._updateHints());
            this._overlay.set_cursor_type(Clutter.CursorType.DEFAULT);
            return;
        }
        if (!this._closed)
            this._onDone();
    }

    /** @param {string | null} message an OSD to show afterwards, e.g. "Copied …" */
    close(message = null) {
        if (this._closed)
            return;
        this._closed = true;
        this._cancellable.cancel();
        this._cancelFinish();
        if (this._noticeId)
            GLib.source_remove(this._noticeId);
        this._noticeId = 0;
        if (this._grab)
            Main.popModal(this._grab);
        this._grab = null;

        const overlay = this._overlay;
        this._overlay = null;
        if (overlay) {
            overlay.reactive = false;
            fading.add(overlay);
            overlay.ease({
                opacity: 0,
                duration: FADE_OUT_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => {
                    if (fading.delete(overlay))
                        overlay.destroy();
                },
            });
        }
        if (message !== null)
            Main.osdWindowManager.showOne(this._monitorIndex, Gio.ThemedIcon.new('edit-copy-symbolic'), message, null, null);
        this._onClosed();
    }

    _buildUi(content) {
        const {width, height} = global.stage;
        this._overlay = new St.Widget({
            reactive: true, can_focus: true, x: 0, y: 0, width, height,
            accessible_name: 'Screen text',
        });

        const frozen = new St.Widget({x: 0, y: 0, width, height});
        frozen.set_content(content);
        this._overlay.add_child(frozen);

        this._dim = new St.Widget({style_class: 'screen-text-dim', x: 0, y: 0, width, height, opacity: 0});
        this._overlay.add_child(this._dim);

        this._highlights = new Highlights(this._overlay);

        this._chips = new St.Widget({x: 0, y: 0, width, height});  // QR chips (reactive)
        this._overlay.add_child(this._chips);

        const monitor = Main.layoutManager.monitors[this._monitorIndex] ?? Main.layoutManager.primaryMonitor;
        this._hints = new HintBar(monitor);
        this._overlay.add_child(this._hints.actor);
        this._updateHints();

        this._overlay.connect('button-press-event', (_a, e) => this._onPress(e));
        this._overlay.connect('motion-event', (_a, e) => this._onMotion(e));
        this._overlay.connect('button-release-event', (_a, e) => this._onRelease(e));
        this._overlay.connect('key-press-event', (_a, e) => this._onKey(e));

        Main.uiGroup.add_child(this._overlay);
        Main.uiGroup.set_child_above_sibling(this._overlay, null);
    }

    // --- recognition ---

    _onItem({word, qr}) {
        if (qr) {
            const chip = new QrChip(qr, {
                copy: (text, message) => this._copy(text, message),
                open: uri => this._open(uri),
            });
            this._chips.add_child(chip.actor);
            chip.place();
            return;
        }
        this._layout.add([word]);
        this._addWords([word]);
        if (this._drag?.moved)  // the selection being dragged may now include it
            this._updateDrag(...this._drag.last);
    }

    _addWords(words) {
        for (const word of words) {
            this._highlights.appear(word);
            if (linkOf(word.text))
                this._highlights.link(word);
        }
    }

    _onDone() {
        this._reading = false;
        this._overlay.set_cursor_type(Clutter.CursorType.CROSSHAIR);

        const pending = this._pending;
        this._pending = null;
        if (pending)
            pending();
        else if (this._layout.isEmpty && this._chips.get_n_children() === 0)
            this._notice('No text found', () => this.close());
        else
            this._updateHints();
    }

    /** Read a region again, more thoroughly; then select what was found in it. */
    async _reread(rect, base, keepOpen) {
        this._busy = true;
        this._highlights.marquee(rect, true);
        this._updateHints();
        const words = [];
        try {
            await this._recogniser.readRegion(rect, item => item.word && words.push(item.word), this._cancellable);
        } catch (e) {
            if (this._closed)
                return;
            this._logger.error(`reading a region failed: ${e.message}`);
        }
        if (this._closed)
            return;
        this._busy = false;
        this._highlights.marquee(null);

        const added = this._layout.replaceRegion(rect, words);
        this._addWords(added);
        if (added.length === 0) {
            this._select(base);
            this._notice('No text found there', () => this._updateHints());
            return;
        }
        this._select(added, base);
        if (keepOpen)
            this._updateHints();
        else
            this._finish();
    }

    /** A box selection was let go: copy what's in it, or read it again if there's nothing. */
    _resolveBox(rect, base, {force = false, keepOpen = false} = {}) {
        const inside = this._layout.inRect(rect);
        if ((force || inside.length === 0) && rect.w >= MIN_REGION && rect.h >= MIN_REGION) {
            this._reread(rect, base, keepOpen);
            return;
        }
        this._select(inside, base);
        if (keepOpen)
            this._updateHints();
        else
            this._finish();
    }

    // --- hints: always about what you're doing right now ---

    _updateHints() {
        if (this._noticeId)
            return;  // a notice is showing; it calls back when it's done
        const drag = this._drag;
        const n = this._selection.length;

        if (this._busy) {
            this._hints.showBusy('Reading this area again…');
        } else if (drag?.moved && drag.rect && (drag.reread || (!this._reading && n === drag.base.length))) {
            this._hints.show(drag.reread ? 'Read this area again' : 'No text found here',
                ['Release', drag.reread ? 'read & copy' : 'read again']);
        } else if (drag?.moved) {
            // what will be copied: catches misread text before it's pasted somewhere
            const text = this._layout.textOf(this._selection);
            this._hints.show(n ? `“${shorten(text, PREVIEW_LENGTH)}”` : 'Nothing selected', {muted: plural(n, 'word')},
                ['Release', drag.shift ? 'add' : 'copy']);
        } else if (this._reading && n === 0) {
            this._hints.showBusy('Reading text…');
        } else if (n > 0 && !this._finishId) {
            this._hints.show(`${plural(n, 'word')} selected`, ['Shift', 'add more'], ['Enter', 'copy'], ['Esc', 'cancel']);
        } else if (this._hovered && linkOf(this._hovered.text)) {
            this._hints.show(['Ctrl+click', 'open link'], ['Drag', 'copy'], ['Esc', 'close']);
        } else {
            this._hints.show(['Shift', 'add more'], ['Ctrl+A', 'all'], ['Ctrl+drag', 'read area again'], ['Esc', 'close']);
        }
    }

    /** A short message, then `then()`. */
    _notice(message, then) {
        this._hints.show(message);
        if (this._noticeId)
            GLib.source_remove(this._noticeId);
        this._noticeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, NOTICE_MS, () => {
            this._noticeId = 0;
            then();
            return GLib.SOURCE_REMOVE;
        });
    }

    // --- selection and actions ---

    _select(words, base = []) {
        this._selection = this._layout.ordered([...base, ...words]);
        this._highlights.selection(this._layout.selectionRects(this._selection));
    }

    /** Copy the selection and get out of the way. */
    _finish() {
        if (this._selection.length === 0) {
            this._updateHints();
            return;
        }
        const text = this._layout.textOf(this._selection);
        this._copy(text, `Copied “${shorten(text, PREVIEW_LENGTH)}”`);
    }

    _copy(text, message) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        this.close(message);
    }

    _open(uri) {
        this.close();
        try {
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        } catch (e) {
            this._logger.error(`can't open ${uri}: ${e.message}`);
            Main.notifyError('Can’t open the link', e.message);
        }
    }

    _cancelFinish() {
        if (this._finishId)
            GLib.source_remove(this._finishId);
        this._finishId = 0;
    }

    // --- input ---

    /** Is the event for a QR chip's buttons? Then it's theirs: stopping it here would
     *  cancel their click gesture. */
    _forChip(event) {
        const actor = global.stage.get_event_actor(event);
        return actor !== null && this._chips.contains(actor);
    }

    _onPress(event) {
        if (this._forChip(event))
            return Clutter.EVENT_PROPAGATE;
        const button = event.get_button();
        if (button === Clutter.BUTTON_SECONDARY) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        if (button !== Clutter.BUTTON_PRIMARY || this._busy)
            return Clutter.EVENT_STOP;
        this._cancelFinish();

        const [x, y] = event.get_coords();
        const state = event.get_state();
        const shift = (state & Clutter.ModifierType.SHIFT_MASK) !== 0;
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const alt = (state & Clutter.ModifierType.MOD1_MASK) !== 0;

        const time = event.get_time();
        const last = this._clicks;
        const sameSpot = Math.abs(x - last.x) <= DRAG_THRESHOLD && Math.abs(y - last.y) <= DRAG_THRESHOLD;
        const count = time - last.time <= doubleClickTime() && sameSpot ? last.count + 1 : 1;
        // what Shift adds to; the same for every click of a double/triple click
        const base = count > 1 ? last.base : shift ? this._selection : [];
        this._clicks = {time, x, y, count, base};

        const hit = this._layout.wordAt(x, y, HIT_SLOP);
        if (count >= 2 && hit) {
            const scope = count === 2 ? [hit]
                : count === 3 ? this._layout.lineOf(hit) : this._layout.paragraphOf(hit);
            this._select(scope, base);
            this._drag = {clicks: true, shift};
            return Clutter.EVENT_STOP;
        }

        this._drag = {
            x, y, base, shift,
            last: [x, y],
            moved: false,
            reread: ctrl,            // Ctrl+drag reads the box again; Ctrl+click opens a link
            rect: ctrl || alt || !hit,
            anchor: hit,
        };
        return Clutter.EVENT_STOP;
    }

    _updateDrag(x, y) {
        const drag = this._drag;
        drag.last = [x, y];
        if (drag.rect) {
            const rect = rectBetween(drag.x, drag.y, x, y);
            this._highlights.marquee(rect);
            if (!drag.reread)
                this._select(this._layout.inRect(rect), drag.base);
        } else {
            this._select(this._layout.range(drag.anchor, this._layout.nearestWord(x, y)), drag.base);
        }
        this._updateHints();
    }

    _onMotion(event) {
        if (!this._drag && this._forChip(event)) {
            this._highlights.hover(null);
            return Clutter.EVENT_PROPAGATE;
        }
        const [x, y] = event.get_coords();
        this._hints.avoid(x, y);

        const drag = this._drag;
        if (!drag) {
            const hit = this._busy ? null : this._layout.wordAt(x, y, HIT_SLOP);
            const idle = this._reading ? Clutter.CursorType.PROGRESS : Clutter.CursorType.CROSSHAIR;
            this._overlay.set_cursor_type(hit ? Clutter.CursorType.TEXT : idle);
            this._highlights.hover(hit);
            if (hit !== this._hovered) {
                this._hovered = hit;
                this._updateHints();
            }
            return Clutter.EVENT_STOP;
        }
        if (drag.clicks)
            return Clutter.EVENT_STOP;
        if (!drag.moved &&
            Math.abs(x - drag.x) <= DRAG_THRESHOLD && Math.abs(y - drag.y) <= DRAG_THRESHOLD)
            return Clutter.EVENT_STOP;
        if (!drag.moved) {
            drag.moved = true;
            this._highlights.hover(null);
        }
        this._updateDrag(x, y);
        return Clutter.EVENT_STOP;
    }

    _onRelease(event) {
        if (!this._drag && this._forChip(event))
            return Clutter.EVENT_PROPAGATE;
        if (event.get_button() !== Clutter.BUTTON_PRIMARY || !this._drag)
            return Clutter.EVENT_STOP;
        const drag = this._drag;
        this._drag = null;

        if (drag.clicks) {
            // word/row/paragraph: wait a moment in case another click widens it
            if (!drag.shift) {
                this._finishId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, doubleClickTime(), () => {
                    this._finishId = 0;
                    this._finish();
                    return GLib.SOURCE_REMOVE;
                });
            }
            this._updateHints();
            return Clutter.EVENT_STOP;
        }

        if (!drag.moved) {
            const link = drag.reread && drag.anchor ? linkOf(drag.anchor.text) : null;
            if (link) {
                this._open(link);
            } else if (!drag.anchor && !drag.shift) {
                this._select([]);  // a click on empty space drops the selection
                this._updateHints();
            }
            return Clutter.EVENT_STOP;
        }

        const [x, y] = drag.last;
        let complete;
        if (drag.rect) {
            const rect = rectBetween(drag.x, drag.y, x, y);
            complete = () => {
                this._highlights.marquee(null);
                this._resolveBox(rect, drag.base, {force: drag.reread, keepOpen: drag.shift});
            };
        } else {
            complete = () => {
                this._select(this._layout.range(drag.anchor, this._layout.nearestWord(x, y)), drag.base);
                if (drag.shift)
                    this._updateHints();
                else
                    this._finish();
            };
        }

        if (this._reading)  // more words may still land in it: finish when they're all in
            this._pending = complete;
        else
            complete();
        this._updateHints();
        return Clutter.EVENT_STOP;
    }

    _onKey(event) {
        const sym = event.get_key_symbol();
        const state = event.get_state();
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const isC = sym === Clutter.KEY_c || sym === Clutter.KEY_C;
        const isA = sym === Clutter.KEY_a || sym === Clutter.KEY_A;
        const superKey = (state & (Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK)) !== 0;

        if (sym === Clutter.KEY_Escape || (isC && superKey)) {
            this.close();
        } else if (this._busy) {
            // reading a region again: only closing is possible meanwhile
        } else if ((ctrl && isC) || sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
            this._cancelFinish();
            const copy = () => {
                if (this._selection.length === 0)
                    this._select(this._layout.words);
                this._finish();
            };
            if (this._reading)
                this._pending = copy;
            else
                copy();
        } else if (ctrl && isA) {
            this._select(this._layout.words);
            this._updateHints();
        }
        return Clutter.EVENT_STOP;
    }
}
