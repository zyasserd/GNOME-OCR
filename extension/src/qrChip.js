// A chip on top of a decoded QR code: what it holds, and what can be done with it.
//
//   [▦  example.com/hello   Open   Copy]

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {describeQr} from './entities.js';

const MARGIN = 8;   // px kept from the screen edges

export class QrChip {
    /**
     * @param {import('./layout.js').QrCode} qr
     * @param {object} actions
     * @param {(text: string, message: string) => void} actions.copy
     * @param {(uri: string) => void} actions.open
     */
    constructor(qr, {copy, open}) {
        const info = describeQr(qr.data);
        this.actor = new St.BoxLayout({style_class: 'screen-text-qr', reactive: true, opacity: 0});
        this.actor.add_child(new St.Icon({icon_name: 'qr-code-symbolic', fallback_icon_name: 'view-grid-symbolic', style_class: 'screen-text-qr-icon', y_align: Clutter.ActorAlign.CENTER}));
        this.actor.add_child(new St.Label({text: info.label, style_class: 'screen-text-qr-label', y_align: Clutter.ActorAlign.CENTER}));

        const button = (label, primary, onClicked) => {
            const b = new St.Button({
                label,
                style_class: `screen-text-qr-button${primary ? ' primary' : ''}`,
                can_focus: true,
            });
            b.set_cursor_type(Clutter.CursorType.POINTER);
            b.connect('clicked', onClicked);
            this.actor.add_child(b);
        };
        if (info.uri)
            button('Open', true, () => open(info.uri));
        button(info.copyLabel, !info.uri, () => copy(info.copyText, info.copied));

        this._qr = qr;
    }

    /** Centre it on the code (kept on screen) and fade it in; call once it's on stage. */
    place() {
        const [, w] = this.actor.get_preferred_width(-1);
        const [, h] = this.actor.get_preferred_height(w);
        const {width, height} = global.stage;
        const qr = this._qr;
        const x = Math.min(Math.max(qr.x + (qr.w - w) / 2, MARGIN), width - w - MARGIN);
        const y = Math.min(Math.max(qr.y + (qr.h - h) / 2, MARGIN), height - h - MARGIN);
        this.actor.set_position(Math.round(x), Math.round(y));
        this.actor.ease({opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }
}
