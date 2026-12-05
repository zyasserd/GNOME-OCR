# Screen Text

Copy any text on your screen. A GNOME Shell extension: press <kbd>Super</kbd>+<kbd>C</kbd>,
the screen freezes, its text lights up as it's recognised, and you select it like text in
a document — drag across it and let go, and it's on the clipboard.

Everything runs locally: OpenCV finds the text, [tesseract](https://github.com/tesseract-ocr/tesseract)
reads it. The first words appear after ~0.2 s, a whole 1920×1200 screen takes ~0.6 s.

## Using it

| | |
|---|---|
| <kbd>Super</kbd>+<kbd>C</kbd> | freeze the screen (again, or <kbd>Esc</kbd>, or right click: close) |
| drag across text | select in reading order; let go to copy and close |
| drag from empty space | select the words in a box |
| a box over text that wasn't found | that area is read again, enlarged and more thoroughly |
| <kbd>Ctrl</kbd>+drag | read the area in the box again, then copy it |
| double / triple / quadruple click | word / row / paragraph |
| <kbd>Shift</kbd> + any of these | collect several pieces; <kbd>Enter</kbd> copies them all |
| <kbd>Ctrl</kbd>+<kbd>A</kbd>, <kbd>Enter</kbd> | select everything, copy |
| <kbd>Ctrl</kbd>+click a link | open it (links and emails are underlined) |
| QR codes | a chip on each shows what it holds: **Open** / **Copy** (Wi-Fi: **Copy password**) |

While you drag, the bar at the bottom previews what will be copied, so misread text is
caught before it's pasted somewhere. You can start selecting before the recognition is
finished; the selection is completed when the last words are in.

Copied text keeps the layout: spaces within a row, a line break between rows, a blank
line between blocks; a sidebar is read before the page next to it, a table row by row.

## Installing

GNOME Shell 50–52 (developed and tested on 51). The extension needs its OCR helper (`screen-text-ocr`), Python with
OpenCV and tesseract, so it's installed with Nix (or by hand, see below) rather than from
extensions.gnome.org.

### NixOS / Home Manager (flake)

```nix
# flake.nix
inputs.screen-text = {
  url = "github:zyasserd/GNOME-OCR";
  inputs.nixpkgs.follows = "nixpkgs";
};
```

With Home Manager (recommended: enabling an extension is a per-user setting):

```nix
home-manager.users.alice.imports = [ inputs.screen-text.homeManagerModules.default ];

# in the Home Manager configuration
programs.screenText = {
  enable = true;
  # keybindings = [ "<Super>c" ];
  # languages = [ "eng" "deu" ];   # tesseract language codes
};
```

Or system-wide, with `inputs.screen-text.nixosModules.default` and the same options. It
enables the extension through a system default, which a user's own list of enabled
extensions overrides (then: `gnome-extensions enable screen-text@zyasserd.github.io`).

Log out and back in afterwards: GNOME on Wayland only loads new extensions on login.

The packages are also available directly — `packages.<system>.extension`,
`packages.<system>.screen-text-ocr` — and as an overlay (`overlays.default`).

### By hand

1. Install the helper and its dependencies: `pip install ./ocr` (needs `numpy` and
   `opencv-python-headless`) and tesseract with the languages you want; check that
   `screen-text-ocr --image some-screenshot.png` prints words.
2. Install the extension: `glib-compile-schemas extension/src/schemas`, then copy
   `extension/src` to `~/.local/share/gnome-shell/extensions/screen-text@zyasserd.github.io`.
   It finds `screen-text-ocr` on `$PATH`.
3. Log out and back in, then `gnome-extensions enable screen-text@zyasserd.github.io`.

## How it works

Tesseract is accurate on screen text, but slow on a whole screen (2–30 s): most of the
time goes into its page layout analysis. So the layout is done differently:

1. **Detection** (~50 ms, no model): edges, smeared horizontally so each line of text
   becomes one blob; blobs of text-like size are lines. A second, more sensitive pass
   finds faint text; blocks taller than a line are split at the gaps between lines.
2. **Reading order**: a recursive XY-cut over the line boxes (columns, tables, rows).
3. **Recognition**: the line crops are dealt out, top to bottom, to a few
   single-threaded tesseract processes (`--psm 7`, one line each, fast models); small
   text is enlarged 2× first. Each line's words are printed as soon as it's read.
4. **QR codes** are decoded with OpenCV meanwhile.

On a dense 1920×1200 test screen this reads 1678 of its 1680 words, correctly and in
reading order, in ~2 s; tesseract's own layout analysis with its most accurate models
takes ~21 s for the same result.

The extension (`extension/src`) freezes the screen with GNOME Shell's screenshot API,
pipes the raw pixels to the helper and draws the words as they arrive.

## Developing

```sh
nix flake check          # builds both packages, running all tests (pytest, node --test)
nix build .#extension    # the extension, with the helper's path filled in
nix develop              # python + opencv + tesseract + node for working on it
nix run .#screen-text-ocr -- --image screenshot.png
```

- `ocr/` — the recogniser (Python): `detect.py`, `layout.py`, `recognise.py`, `qr.py`,
  `pipeline.py`, `cli.py`; tests in `ocr/tests`.
- `extension/src` — the extension: `session.js` (one use: input, selection),
  `ocr.js` (running the helper), `layout.js` and `entities.js` (pure logic, tested with
  node in `extension/tests`), `highlights.js`, `hintBar.js`, `qrChip.js`.
- `nix/` — the NixOS and Home Manager modules.

Logs: `journalctl --user -b -g 'Screen Text'`.

## Limitations

- Languages are fixed when the helper is built (`languages`); fast models are used for
  English, other languages use tesseract's default models.
- OCR is OCR: some words are misread, icons next to text sometimes become a stray
  character, and short, faint all-caps words can be mistaken for icons and dropped.
- Tables whose rows don't all line up may be read column by column.

## License

GPL-2.0-or-later, like GNOME Shell. See [LICENSE](LICENSE).
