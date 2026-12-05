// Everything drawn over the frozen screen: words lighting up as they're recognised,
// the hovered word, the selection and the selection box. None of it is reactive:
// events go to the session.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

const PAD = 2;                 // highlights are this much larger than the word boxes
const APPEAR_IN_MS = 120;
const APPEAR_HOLD_MS = 250;
const APPEAR_OUT_MS = 600;

function place(actor, rect, pad = PAD) {
    actor.set_position(Math.round(rect.x - pad), Math.round(rect.y - pad));
    actor.set_size(Math.round(rect.w + 2 * pad), Math.round(rect.h + 2 * pad));
}

export class Highlights {
    /** @param {Clutter.Actor} parent full-stage container */
    constructor(parent) {
        const {width, height} = global.stage;
        this._appearLayer = new St.Widget({x: 0, y: 0, width, height});
        this._linkLayer = new St.Widget({x: 0, y: 0, width, height});
        this._hover = new St.Widget({style_class: 'screen-text-hover', visible: false});
        this._selectionLayer = new St.Widget({x: 0, y: 0, width, height});
        this._marquee = new St.Widget({style_class: 'screen-text-marquee', visible: false});
        for (const actor of [this._appearLayer, this._linkLayer, this._hover, this._selectionLayer, this._marquee])
            parent.add_child(actor);
        /** @type {Map<number, St.Widget>} line -> its selection band */
        this._bands = new Map();
    }

    /**
     * A word was just recognised: it glows for a moment, so the text visibly appears
     * as it's read (and shows what can be selected, without boxes all over the screen).
     *
     * @param {import('./layout.js').Rect} rect
     */
    appear(rect) {
        const glow = new St.Widget({style_class: 'screen-text-appear', opacity: 0});
        place(glow, rect);
        this._appearLayer.add_child(glow);
        glow.ease({
            opacity: 255,
            duration: APPEAR_IN_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: finished => finished && glow.ease({
                opacity: 0,
                delay: APPEAR_HOLD_MS,
                duration: APPEAR_OUT_MS,
                mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onStopped: () => glow.destroy(),
            }),
        });
    }

    /** A link (or email): underlined, so it's visibly something that can be opened. */
    link(rect) {
        const line = new St.Widget({style_class: 'screen-text-link'});
        line.set_position(Math.round(rect.x), Math.round(rect.y + rect.h + 1));
        line.set_size(Math.round(rect.w), 2);
        this._linkLayer.add_child(line);
    }

    /** @param {import('./layout.js').Rect | null} rect */
    hover(rect) {
        this._hover.visible = rect !== null;
        if (rect)
            place(this._hover, rect);
    }

    /** @param {Map<number, import('./layout.js').Rect>} bands one per line, like an editor's selection */
    selection(bands) {
        for (const [line, band] of this._bands) {
            if (!bands.has(line))
                band.hide();
        }
        for (const [line, rect] of bands) {
            let band = this._bands.get(line);
            if (!band) {
                band = new St.Widget({style_class: 'screen-text-selection'});
                this._selectionLayer.add_child(band);
                this._bands.set(line, band);
            }
            place(band, rect);
            band.show();
        }
    }

    /**
     * @param {import('./layout.js').Rect | null} rect
     * @param {boolean} busy show it as being read again
     */
    marquee(rect, busy = false) {
        this._marquee.visible = rect !== null;
        if (!rect)
            return;
        place(this._marquee, rect, 0);
        this._marquee.remove_all_transitions();
        this._marquee.opacity = 255;
        if (busy) {
            this._marquee.ease({
                opacity: 110,
                duration: 500,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                repeatCount: -1,
                autoReverse: true,
            });
        }
    }
}
