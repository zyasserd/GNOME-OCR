// The hint bar at the bottom centre of a monitor (like the screenshot UI's panel),
// e.g.  [Drag] copy  [Double-click] word  …  It gets out of the pointer's way.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

const AVOID_DISTANCE = 56;    // fades out when the pointer comes this close
const FADE_MS = 150;
const PULSE_MS = 600;

/** @typedef {string | {muted: string} | [string, string]} Hint a message, a secondary
 *  message, or a [key, what it does] pair */

export class HintBar {
    /** @param {{x: number, y: number, width: number, height: number}} monitor */
    constructor(monitor) {
        this._box = new St.BoxLayout({
            style_class: 'screen-text-pill',
            x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END,
        });
        this.actor = new St.Bin({
            x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
            child: this._box,
        });
        this._avoiding = false;
    }

    /**
     * @param {...Hint} hints
     * Called on every pointer motion while dragging: nothing is rebuilt if nothing changed.
     */
    show(...hints) {
        const key = JSON.stringify(hints);
        if (key === this._shown)
            return;
        this._shown = key;
        this._box.destroy_all_children();
        for (const hint of hints) {
            if (hint.muted !== undefined) {
                this._box.add_child(new St.Label({
                    style_class: 'screen-text-pill-muted', text: hint.muted, y_align: Clutter.ActorAlign.CENTER,
                }));
                continue;
            }
            if (typeof hint === 'string') {
                this._box.add_child(new St.Label({
                    style_class: 'screen-text-pill-title', text: hint, y_align: Clutter.ActorAlign.CENTER,
                }));
                continue;
            }
            const [key, action] = hint;
            const pair = new St.BoxLayout({style_class: 'screen-text-hint'});
            pair.add_child(new St.Label({style_class: 'screen-text-key', text: key, y_align: Clutter.ActorAlign.CENTER}));
            pair.add_child(new St.Label({style_class: 'screen-text-action', text: action, y_align: Clutter.ActorAlign.CENTER}));
            this._box.add_child(pair);
        }
    }

    /** A pulsing message, for while something is happening. */
    showBusy(message) {
        if (this._shown === JSON.stringify([message]))
            return;
        this.show(message);
        this._box.get_first_child().ease({
            opacity: 110,
            duration: PULSE_MS,
            mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
            repeatCount: -1,
            autoReverse: true,
        });
    }

    /** Fade out while the pointer is near, so the text underneath can be selected. */
    avoid(x, y) {
        const [bx, by] = this._box.get_transformed_position();
        const [bw, bh] = this._box.get_transformed_size();
        const near = x > bx - AVOID_DISTANCE && x < bx + bw + AVOID_DISTANCE &&
            y > by - AVOID_DISTANCE && y < by + bh + AVOID_DISTANCE;
        if (near === this._avoiding)
            return;
        this._avoiding = near;
        this._box.ease({opacity: near ? 0 : 255, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }
}
