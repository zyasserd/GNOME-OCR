// Freezing the screen and getting its text from the OCR helper, word by word as
// it's recognised.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {OCR_HELPER} from './config.js';
import {parseRow} from './layout.js';

Gio._promisify(Shell.Screenshot.prototype, 'screenshot_stage_to_content');
Gio._promisify(Shell.Screenshot, 'composite_to_stream');
Gio._promisify(Gio.OutputStream.prototype, 'splice_async');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');
Gio._promisify(Gio.Subprocess.prototype, 'wait_async');

const HELPER_TIMEOUT_S = 30;
const HELPER_NAME = 'screen-text-ocr';

/** @returns {string} the helper's path: from the build, else from $PATH */
function helperPath() {
    if (!OCR_HELPER.startsWith('@'))
        return OCR_HELPER;
    const found = GLib.find_program_in_path(HELPER_NAME);
    if (!found)
        throw new Error(`${HELPER_NAME} isn't installed (not found on $PATH)`);
    return found;
}
const SIGTERM = 15;

/**
 * @typedef {object} Frame the frozen screen
 * @property {Clutter.Content} content
 * @property {number} scale
 */

// Not Gio._promisify(): GNOME Shell already promisifies read_line_async with the
// finish function that returns bytes, and a second _promisify() is a no-op.
function readLine(stream, cancellable) {
    return new Promise((resolve, reject) => {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (_s, result) => {
            try {
                resolve(stream.read_line_finish_utf8(result)[0]);
            } catch (e) {
                reject(e);
            }
        });
    });
}

/** @returns {Promise<Frame>} */
export async function captureStage() {
    const [content, scale] = await new Shell.Screenshot().screenshot_stage_to_content();
    return {content, scale};
}

/** Runs the OCR helper on one frozen frame (the whole screen, or regions of it again). */
export class Recogniser {
    /** @param {Frame} frame */
    static async create({content, scale}) {
        // composite_to_stream also PNG-encodes the frame into the stream; that's unused
        const stream = Gio.MemoryOutputStream.new_resizable();
        const pixbuf = await Shell.Screenshot.composite_to_stream(
            content.get_texture(), 0, 0, -1, -1, scale, null, 0, 0, 1, stream);
        stream.close(null);
        return new Recogniser(pixbuf);
    }

    constructor(pixbuf) {
        this._pixbuf = pixbuf;
        this._factor = pixbuf.get_width() / global.stage.width;  // image px per stage px
    }

    /**
     * Read the whole screen.
     *
     * @param {(item: {word: import('./layout.js').Word} | {qr: import('./layout.js').QrCode}) => void} onItem
     *   called as words (and QR codes) are recognised
     * @param {Gio.Cancellable} cancellable stops the helper (and its workers)
     */
    readScreen(onItem, cancellable) {
        return this._run([], onItem, cancellable);
    }

    /**
     * Read a region again, more thoroughly.
     *
     * @param {import('./layout.js').Rect} rect in stage coordinates
     */
    readRegion(rect, onItem, cancellable) {
        const f = this._factor;
        const region = [rect.x, rect.y, rect.w, rect.h].map(v => `${Math.round(v * f)}`);
        return this._run(['--region', ...region], onItem, cancellable);
    }

    async _run(extraArgs, onItem, cancellable) {
        const pixbuf = this._pixbuf;
        const proc = Gio.Subprocess.new([
            helperPath(),
            '--raw', `${pixbuf.get_width()}`, `${pixbuf.get_height()}`,
            `${pixbuf.get_rowstride()}`, `${pixbuf.get_n_channels()}`,
            '--dpi', `${Math.round(96 * this._factor)}`,
            ...extraArgs,
        ], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);

        // SIGTERM rather than SIGKILL: the helper then stops its tesseract workers and
        // removes its temporary files
        const stop = () => proc.send_signal(SIGTERM);
        const cancelId = cancellable.connect(stop);
        let timedOut = false;
        let timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, HELPER_TIMEOUT_S, () => {
            timedOut = true;
            timeoutId = 0;
            stop();
            return GLib.SOURCE_REMOVE;
        });

        try {
            await proc.get_stdin_pipe().splice_async(
                Gio.MemoryInputStream.new_from_bytes(pixbuf.read_pixel_bytes()),
                Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
                GLib.PRIORITY_DEFAULT, cancellable);

            const lines = Gio.DataInputStream.new(proc.get_stdout_pipe());
            for (;;) {
                const row = await readLine(lines, cancellable);
                if (row === null)
                    break;
                const item = parseRow(row, this._factor);
                if (item)
                    onItem(item);
            }
            await proc.wait_async(cancellable);
        } finally {
            cancellable.disconnect(cancelId);
            if (timeoutId)
                GLib.source_remove(timeoutId);
        }

        if (timedOut)
            throw new Error(`OCR helper took longer than ${HELPER_TIMEOUT_S} s`);
        if (!proc.get_successful()) {
            const stderr = await proc.get_stderr_pipe().read_bytes_async(64 * 1024, GLib.PRIORITY_DEFAULT, null);
            const err = new TextDecoder().decode(stderr.toArray()).trim();
            throw new Error(`OCR helper failed (exit ${proc.get_exit_status()}): ${err}`);
        }
    }
}
