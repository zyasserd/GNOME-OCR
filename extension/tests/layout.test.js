// Unit tests for src/layout.js; run by package.nix's checkPhase (`node --test`).

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {parseWord, rectBetween, sameRow, TextLayout, union} from './layout.js';

// two paragraphs: "Hello big world" / "second line", then "Next para"
// (in the order the helper may print them: as they're recognised, not in reading order)
const OUTPUT = [
    '5\t2\t60\t70\t40\t10\t90\tpara',
    '0\t0\t60\t10\t30\t10\t95\tbig',
    '0\t1\t10\t30\t60\t10\t93\tsecond',
    '0\t0\t10\t10\t40\t10\t96\tHello',
    '5\t2\t10\t70\t40\t10\t91\tNext',
    '0\t0\t100\t10\t50\t10\t94\tworld',
    '0\t1\t80\t30\t40\t10\t92\tline',
];

function layout() {
    const l = new TextLayout();
    l.add(OUTPUT.map(row => parseWord(row, 1)));
    return l;
}
const texts = words => words.map(w => w.text);
const word = (l, text) => l.words.find(w => w.text === text);

test('parseWord scales to stage coordinates and skips bad rows', () => {
    assert.deepEqual(parseWord(OUTPUT[3], 2), {text: 'Hello', par: '0', line: 0, x: 5, y: 5, w: 20, h: 5});
    assert.equal(parseWord('garbage', 1), null);
    assert.equal(parseWord('1\t2\tx\t0\t0\t0\t9\tbad', 1), null);
});

test('words streamed in any order end up in reading order', () => {
    assert.deepEqual(texts(layout().words), ['Hello', 'big', 'world', 'second', 'line', 'Next', 'para']);
});

test('union and rectBetween', () => {
    assert.deepEqual(union([{x: 0, y: 5, w: 10, h: 5}, {x: 20, y: 0, w: 5, h: 5}]), {x: 0, y: 0, w: 25, h: 10});
    assert.deepEqual(rectBetween(10, 10, 0, 30), {x: 0, y: 10, w: 10, h: 20});
});

test('wordAt hits words and a little around them, not far away', () => {
    const l = layout();
    assert.equal(l.wordAt(20, 15, 6)?.text, 'Hello');
    assert.equal(l.wordAt(53, 15, 6)?.text, 'Hello', 'in the gap between words: nearest one');
    assert.equal(l.wordAt(300, 15, 6), null);
    assert.equal(l.wordAt(20, 50, 6), null);
});

test('nearestWord prefers the same row', () => {
    const l = layout();
    assert.equal(l.nearestWord(400, 15).text, 'world', 'past the end of the line: its last word');
    assert.equal(l.nearestWord(400, 33).text, 'line');
});

test('range works both ways, and survives words being inserted', () => {
    const l = layout();
    const [a, b] = [word(l, 'line'), word(l, 'big')];
    assert.deepEqual(texts(l.range(a, b)), ['big', 'world', 'second', 'line']);
    l.add([parseWord('0\t0\t160\t10\t20\t10\t90\tagain', 1)]);
    assert.deepEqual(texts(l.range(a, b)), ['big', 'world', 'again', 'second', 'line']);
});

test('line, paragraph and box selection', () => {
    const l = layout();
    assert.deepEqual(texts(l.lineOf(word(l, 'big'))), ['Hello', 'big', 'world']);
    assert.deepEqual(texts(l.paragraphOf(word(l, 'line'))), ['Hello', 'big', 'world', 'second', 'line']);
    assert.deepEqual(texts(l.inRect({x: 0, y: 25, w: 200, h: 60})), ['second', 'line', 'Next', 'para']);
});

test('textOf joins words, lines and paragraphs, whatever order they were picked in', () => {
    const l = layout();
    const picked = ['Next', 'big', 'line', 'world', 'second'].map(t => word(l, t));
    assert.equal(l.textOf(picked), 'big world\nsecond line\n\nNext');
});

test('selectionRects gives one band per line', () => {
    const l = layout();
    const bands = l.selectionRects(['big', 'world', 'second'].map(t => word(l, t)));
    assert.deepEqual([...bands.keys()], [0, 1]);
    assert.deepEqual(bands.get(0), {x: 60, y: 10, w: 90, h: 10});
});

test('replaceRegion swaps the words in a region for re-read ones, sorted last', () => {
    const l = layout();
    const reread = [parseWord('0\t0\t10\t70\t90\t10\t95\tNextpara', 1)];
    const added = l.replaceRegion({x: 0, y: 60, w: 200, h: 30}, reread);
    assert.deepEqual(texts(l.words), ['Hello', 'big', 'world', 'second', 'line', 'Nextpara']);
    assert.equal(added[0].line, 3, 'a new line after the others');
    assert.notEqual(added[0].par, '0', 'its own paragraph');
});

test('empty layout', () => {
    const l = new TextLayout();
    assert.ok(l.isEmpty);
    assert.equal(l.nearestWord(0, 0), null);
    assert.deepEqual(l.range(null, null), []);
});

// one visual row detected as three boxes (a coloured phrase in the middle, tops a
// pixel apart), then a list with normal spacing, then a block further down
function screen() {
    const l = new TextLayout();
    l.add([
        '0\t0\t10\t101\t40\t10\t95\tYour',
        '0\t0\t55\t101\t50\t10\t95\tplan',
        '1\t1\t115\t99\t90\t13\t95\tWednesday,',
        '2\t2\t215\t100\t30\t11\t95\tGet',
        '2\t2\t250\t100\t30\t11\t95\tmore',
        '3\t3\t10\t125\t60\t10\t95\tSettings',
        '4\t4\t10\t145\t60\t10\t95\tDownloads',
        '5\t5\t10\t200\t60\t10\t95\tFooter',
    ].map(r => parseWord(r, 1)));
    return l;
}

test('pieces of one row are joined with spaces, not line breaks', () => {
    const l = screen();
    assert.equal(l.textOf(l.words), 'Your plan Wednesday, Get more\nSettings\nDownloads\n\nFooter');
});

test('sameRow ignores small differences in height and top', () => {
    const l = screen();
    assert.ok(sameRow(word(l, 'plan'), word(l, 'Wednesday,')));
    assert.ok(!sameRow(word(l, 'Get'), word(l, 'Settings')));
});

test('triple click takes the whole visual row', () => {
    const l = screen();
    assert.deepEqual(texts(l.lineOf(word(l, 'Wednesday,'))), ['Your', 'plan', 'Wednesday,', 'Get', 'more']);
});
