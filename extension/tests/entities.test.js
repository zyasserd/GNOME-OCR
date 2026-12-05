// Unit tests for src/entities.js; run by package.nix's checkPhase (`node --test`).

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {describeQr, linkOf, shorten} from './entities.js';
import {parseRow} from './layout.js';

test('links and emails are recognised, with punctuation around them trimmed', () => {
    assert.equal(linkOf('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    assert.equal(linkOf('(www.example.org).'), 'https://www.example.org');
    assert.equal(linkOf('torbox.app/settings?section=account'), 'https://torbox.app/settings?section=account');
    assert.equal(linkOf('someone@example.com,'), 'mailto:someone@example.com');
});

test('ordinary words and file names are not links', () => {
    for (const word of ['hello', 'kaplan_2005.pdf', 'e.g.', '9:27', 'v0.22.3', 'https://', 'settings.py'])
        assert.equal(linkOf(word), null, word);
});

test('shorten cuts long text with an ellipsis', () => {
    assert.equal(shorten('short', 10), 'short');
    assert.equal(shorten('a  long\nline of text', 10), 'a long li…');
});

test('a Wi-Fi QR code offers its password', () => {
    const info = describeQr(String.raw`WIFI:S:My\;Home;T:WPA;P:se\:cret;;`);
    assert.equal(info.label, 'Wi-Fi “My;Home”');
    assert.equal(info.copyText, 'se:cret');
    assert.equal(info.copyLabel, 'Copy password');
    assert.equal(info.uri, null);
});

test('a link QR code can be opened', () => {
    const info = describeQr('https://www.example.com/hello?x=1');
    assert.equal(info.uri, 'https://www.example.com/hello?x=1');
    assert.equal(info.label, 'example.com/hello?x=1');
    assert.equal(info.copyText, 'https://www.example.com/hello?x=1');
});

test('any other QR code is copied as it is', () => {
    const info = describeQr('just some\ttext');
    assert.equal(info.uri, null);
    assert.equal(info.copyText, 'just some\ttext');
});

test('QR rows are parsed, contents decoded from JSON', () => {
    const {qr} = parseRow('qr\t0\t100\t200\t50\t50\t100\t"line1\\nline2\\twith tab"', 2);
    assert.deepEqual(qr, {x: 50, y: 100, w: 25, h: 25, data: 'line1\nline2\twith tab'});
    assert.equal(parseRow('qr\t0\t1\t1\t1\t1\t100\tnot json', 1), null);
});
