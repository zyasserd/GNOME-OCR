"""Command line: `screen-text-ocr --raw W H STRIDE CHANNELS < pixels` or `--image file.png`.

Prints one word per line as it's recognised, tab-separated:
    paragraph  line  x  y  width  height  confidence  text
(pixel coordinates of the input image). `line` is the line's position in reading
order, so sorting by (line, x) puts the words in order.
QR codes come first, as  qr  0  x  y  width  height  100  "contents as a JSON string"

With `--region X Y W H`, only that region is read, more thoroughly (for text the
whole-screen pass missed).

Defaults come from the environment (the Nix wrapper sets them):
    SCREEN_TEXT_LANGUAGES  tesseract languages, e.g. "eng+deu"   (default: eng)
    TESSDATA_PREFIX        where tesseract finds the models      (read by tesseract)
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
from typing import BinaryIO, TextIO

import cv2
import numpy as np

from . import __version__
from .models import Box, QrCode, Word
from .pipeline import read_region, read_screen
from .recognise import Tesseract


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="screen-text-ocr", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--raw", nargs=4, type=int, metavar=("WIDTH", "HEIGHT", "STRIDE", "CHANNELS"),
                        help="read raw RGB(A) pixels from stdin, laid out like a GdkPixbuf")
    source.add_argument("--image", metavar="FILE", help="read an image file (for testing)")
    parser.add_argument("--region", nargs=4, type=int, metavar=("X", "Y", "W", "H"),
                        help="only read this region, more thoroughly")
    parser.add_argument("--dpi", type=int, default=96, help="96 x the UI scale (default: 96)")
    parser.add_argument("--languages", default=os.environ.get("SCREEN_TEXT_LANGUAGES", "eng"))
    parser.add_argument("--tesseract", default="tesseract", help="tesseract executable")
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 1),
                        help="parallel tesseract processes (default: min(8, CPUs))")
    return parser.parse_args(argv)


def load_raw(stream: BinaryIO, width: int, height: int, stride: int, channels: int) -> np.ndarray:
    """A BGR image from GdkPixbuf-style pixels (rows padded to `stride`, last row not)."""
    if channels not in (3, 4) or stride < width * channels:
        raise ValueError(f"unsupported layout: {width}x{height}, stride {stride}, {channels} channels")
    raw = np.frombuffer(stream.read(), np.uint8)
    raw = np.pad(raw, (0, max(0, stride * height - raw.size)))
    rgb = raw[: stride * height].reshape(height, stride)[:, : width * channels].reshape(height, width, channels)
    return cv2.cvtColor(rgb, cv2.COLOR_RGBA2BGR if channels == 4 else cv2.COLOR_RGB2BGR)


def write_item(item: Word | QrCode, out: TextIO) -> None:
    b = item.box
    if isinstance(item, QrCode):
        # JSON: QR contents can hold tabs and newlines
        out.write(f"qr\t0\t{b.x}\t{b.y}\t{b.w}\t{b.h}\t100\t{json.dumps(item.data)}\n")
    else:
        out.write(f"{item.paragraph}\t{item.line}\t{b.x}\t{b.y}\t{b.w}\t{b.h}\t{item.confidence:.0f}\t{item.text}\n")


def _exit_on_sigterm(signum: int, _frame: object) -> None:
    # unwinds normally, so tesseract workers are killed and temporary files removed
    raise SystemExit(128 + signum)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    signal.signal(signal.SIGTERM, _exit_on_sigterm)
    sys.stdout.reconfigure(line_buffering=True)  # every word goes out as soon as it's read
    try:
        if args.raw:
            image = load_raw(sys.stdin.buffer, *args.raw)
        else:
            image = cv2.imread(args.image, cv2.IMREAD_COLOR)
            if image is None:
                raise ValueError(f"can't read {args.image}")
        tesseract = Tesseract(args.tesseract, args.languages, args.dpi, args.workers)
        items = read_region(image, Box(*args.region), tesseract) if args.region else read_screen(image, tesseract)
        for item in items:
            write_item(item, sys.stdout)
    except (ValueError, RuntimeError, OSError) as e:
        print(f"screen-text-ocr: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
