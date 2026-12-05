// The recognised words and the geometry queries selecting them needs.
//
// Words stream in while the screen is being read, so the layout grows; selections
// hold the word objects themselves (indices would shift as words are inserted).
//
// No GNOME imports, so it can be unit-tested with node (see ../tests).

/** @typedef {{x: number, y: number, w: number, h: number}} Rect */
/**
 * @typedef {Rect & {text: string, line: number, par: string}} Word
 * `line` is the line's position in reading order: words sort by (line, x).
 */

/** @typedef {Rect & {data: string}} QrCode */

/**
 * Parse one row of the OCR helper's output, coordinates in image pixels:
 * - a word:     `paragraph line x y w h confidence text`
 * - a QR code:  `qr 0 x y w h 100 "contents as JSON"`
 *
 * @param {string} row
 * @param {number} factor image pixels per stage pixel
 * @returns {{word: Word} | {qr: QrCode} | null} in stage coordinates
 */
export function parseRow(row, factor) {
    const cols = row.split('\t');
    if (cols.length < 8)
        return null;
    const text = cols.slice(7).join('\t').trim();
    const [line, x, y, w, h] = cols.slice(1, 6).map(Number);
    if (!text || [line, x, y, w, h].some(Number.isNaN))
        return null;
    const rect = {x: x / factor, y: y / factor, w: w / factor, h: h / factor};
    if (cols[0] === 'qr') {
        try {
            return {qr: {...rect, data: JSON.parse(text)}};
        } catch {
            return null;
        }
    }
    return {word: {text, par: cols[0], line, ...rect}};
}

/** @returns {Word | null} a word row, parsed (for tests and tools) */
export function parseWord(row, factor) {
    return parseRow(row, factor)?.word ?? null;
}

/**
 * @param {Rect[]} rects non-empty
 * @returns {Rect} the smallest rectangle containing all of them
 */
export function union(rects) {
    const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
    const right = Math.max(...rects.map(r => r.x + r.w)), bottom = Math.max(...rects.map(r => r.y + r.h));
    return {x, y, w: right - x, h: bottom - y};
}

/** @returns {Rect} the rectangle spanned by two corners */
export function rectBetween(x1, y1, x2, y2) {
    return {x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1)};
}

/** @returns {boolean} is the rect's centre inside the area? */
export function centreInside(r, area) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    return cx >= area.x && cx <= area.x + area.w && cy >= area.y && cy <= area.y + area.h;
}

/** @returns {[number, number]} horizontal and vertical distance from a point to a rect */
function distance(r, x, y) {
    return [Math.max(r.x - x, 0, x - (r.x + r.w)), Math.max(r.y - y, 0, y - (r.y + r.h))];
}

const before = (a, b) => a.line - b.line || a.x - b.x;

/** Is b on the same visual row as a? (Not just the same line box: one row of text can
 * be several boxes, e.g. a phrase in another colour or after a wide gap.) */
export function sameRow(a, b) {
    const ac = a.y + a.h / 2, bc = b.y + b.h / 2;
    return (bc >= a.y && bc <= a.y + a.h) || (ac >= b.y && ac <= b.y + b.h);
}

// Between rows further apart than this many word heights, a blank line (a new block).
const BLOCK_GAP = 2;

/** What goes between two consecutive words when copying. */
function separator(prev, w) {
    if (w.line === prev.line || (sameRow(prev, w) && w.x >= prev.x + prev.w))
        return ' ';
    const gap = w.y - (prev.y + prev.h);
    return w.par !== prev.par && gap > BLOCK_GAP * Math.min(prev.h, w.h) ? '\n\n' : '\n';
}

// Vertical distance counts this much more than horizontal, so the nearest word is
// on the same row whenever there is one.
const ROW_BIAS = 4;

export class TextLayout {
    constructor() {
        /** @type {Word[]} in reading order */
        this.words = [];
        this._nextLine = 0;     // for lines added by re-reading a region
    }

    get isEmpty() {
        return this.words.length === 0;
    }

    /** Insert words in reading order. */
    add(words) {
        for (const w of words) {
            let lo = 0, hi = this.words.length;  // binary search: usually appends
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (before(this.words[mid], w) <= 0)
                    lo = mid + 1;
                else
                    hi = mid;
            }
            this.words.splice(lo, 0, w);
            this._nextLine = Math.max(this._nextLine, w.line + 1);
        }
    }

    /**
     * Words read again from a region replace whatever was found there before. Their
     * lines get new ids after all others: re-read text sorts last.
     *
     * @param {Rect} region
     * @param {Word[]} words with their own line numbering
     * @returns {Word[]} the words as added
     */
    replaceRegion(region, words) {
        this.words = this.words.filter(w => !centreInside(w, region));
        const base = this._nextLine;
        const added = words.map(w => ({...w, line: base + w.line, par: `r${base}.${w.par}`}));
        this.add(added);
        return added;
    }

    /** @returns {Word | null} the word under (or within `slop` px of) a point */
    wordAt(x, y, slop) {
        let best = null, bestD = Infinity;
        for (const w of this.words) {
            const [dx, dy] = distance(w, x, y);
            const d = dx + dy * ROW_BIAS;
            if (dx <= slop && dy <= slop / 2 && d < bestD) {
                bestD = d;
                best = w;
            }
        }
        return best;
    }

    /** @returns {Word | null} the nearest word, preferring the same row */
    nearestWord(x, y) {
        let best = null, bestD = Infinity;
        for (const w of this.words) {
            const [dx, dy] = distance(w, x, y);
            if (dx + dy * ROW_BIAS < bestD) {
                bestD = dx + dy * ROW_BIAS;
                best = w;
            }
        }
        return best;
    }

    /** @returns {Word[]} the words from a to b in reading order (either way round) */
    range(a, b) {
        const i = this.words.indexOf(a), j = this.words.indexOf(b);
        if (i < 0 || j < 0)
            return [];
        return this.words.slice(Math.min(i, j), Math.max(i, j) + 1);
    }

    /** @returns {Word[]} the words on the same visual row as `word`, in the same column
     *  (the run of words around it in reading order that stay on its row) */
    lineOf(word) {
        const i = this.words.indexOf(word);
        if (i < 0)
            return [];
        let start = i, end = i;
        while (start > 0 && sameRow(this.words[start - 1], word))
            start--;
        while (end < this.words.length - 1 && sameRow(this.words[end + 1], word))
            end++;
        return this.words.slice(start, end + 1);
    }

    /** @returns {Word[]} the words in the same paragraph as `word` */
    paragraphOf(word) {
        return this.words.filter(w => w.par === word.par);
    }

    /** @returns {Word[]} the words whose centre is inside a rectangle */
    inRect(r) {
        return this.words.filter(w => centreInside(w, r));
    }

    /** @returns {Word[]} the given words (which may be stale) in reading order */
    ordered(words) {
        const set = new Set(words);
        return this.words.filter(w => set.has(w));
    }

    /**
     * @param {Iterable<Word>} words
     * @returns {Map<number, Rect>} one rectangle per line, around the given words on it
     */
    selectionRects(words) {
        const perLine = new Map();
        for (const w of words)
            perLine.set(w.line, [...perLine.get(w.line) ?? [], w]);
        return new Map([...perLine].map(([line, ws]) => [line, union(ws)]));
    }

    /**
     * @param {Iterable<Word>} words
     * @returns {string} in reading order: spaces within a row, a line break between
     *   rows and a blank line between blocks
     */
    textOf(words) {
        let out = '', prev = null;
        for (const w of this.ordered(words)) {
            if (prev)
                out += separator(prev, w);
            out += w.text;
            prev = w;
        }
        return out;
    }
}
