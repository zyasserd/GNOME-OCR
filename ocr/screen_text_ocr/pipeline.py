"""The whole thing: image in, words (and QR codes) out, as they're recognised.

Every word carries its line's position in reading order (`line`) and a paragraph id,
so words can be shown as they arrive and still be put in order.
"""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import cv2
import numpy as np

from .detect import detect_lines
from .layout import paragraphs, reading_order, rows
from .models import Box, QrCode, Word
from .qr import find_qr_codes
from .recognise import Tesseract, is_icon, read_block, recognise

REGION_ZOOM = 2   # a re-read region is enlarged this much first
REGION_PAD = 8    # px of context around it


def read_screen(image: np.ndarray, tesseract: Tesseract = Tesseract(),
                qr_codes: bool = True) -> Iterator[Word | QrCode]:
    """Recognise the text (and QR codes) in a BGR image. `tesseract.dpi` / 96 is the UI
    scale. Words come top-down-ish as they're read; `line` is the line's rank in
    reading order. QR codes come first; the garbage read from their pattern is dropped."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    with ThreadPoolExecutor(1) as pool:
        # OpenCV releases the GIL: this runs while tesseract starts on the text
        codes = pool.submit(find_qr_codes, gray) if qr_codes else None

        lines = detect_lines(gray, tesseract.scale)
        order = reading_order(lines)
        rank = {line: r for r, line in enumerate(order)}
        para = paragraphs(lines)
        seen: list[Box] = []
        qr_boxes: list[Box] | None = None if codes else []
        for word in recognise(image, lines, tesseract, order):
            if qr_boxes is None:  # first word: the QR codes are (almost certainly) found by now
                found = codes.result()
                yield from found
                qr_boxes = [c.box for c in found]
            # line boxes can nest (text inside a frame-like box): the same text read twice
            if (is_icon(word) or any(_mostly_overlaps(word.box, b) for b in seen)
                    or any(_centre_inside(word.box, b) for b in qr_boxes)):
                continue
            seen.append(word.box)
            yield replace(word, line=rank[word.line], paragraph=para[word.line])
        if qr_boxes is None:  # no text at all
            yield from codes.result()


def read_region(image: np.ndarray, region: Box, tesseract: Tesseract = Tesseract()) -> Iterator[Word]:
    """Read one region again, harder: enlarged, so small and faint text gets detected and
    read; and if that still finds nothing, with tesseract's own layout analysis."""
    height, width = image.shape[:2]
    area = region.padded(REGION_PAD, width, height)
    if area.w <= 0 or area.h <= 0:
        return
    crop = cv2.resize(image[area.y:area.bottom, area.x:area.right], None,
                      fx=REGION_ZOOM, fy=REGION_ZOOM, interpolation=cv2.INTER_CUBIC)
    zoomed = replace(tesseract, dpi=tesseract.dpi * REGION_ZOOM)

    words = list(read_screen(crop, zoomed, qr_codes=False))
    if not words:
        found = [w for w in read_block(crop, zoomed) if not is_icon(w)]
        # tesseract's line numbers -> reading order, and each line its own paragraph
        n_lines = max((w.line for w in found), default=-1) + 1
        boxes = [union_of([w.box for w in found if w.line == line]) for line in range(n_lines)]
        rank = {line: r for r, row in enumerate(rows(boxes, range(n_lines))) for line in row}
        words = sorted((replace(w, line=rank[w.line], paragraph=w.line) for w in found),
                       key=lambda w: (w.line, w.box.x))

    for w in words:
        b = w.box
        box = Box(area.x + round(b.x / REGION_ZOOM), area.y + round(b.y / REGION_ZOOM),
                  round(b.w / REGION_ZOOM), round(b.h / REGION_ZOOM))
        if _centre_inside(box, region):
            yield replace(w, box=box)


def union_of(boxes: list[Box]) -> Box:
    if not boxes:
        return Box(0, 0, 0, 0)
    x, y = min(b.x for b in boxes), min(b.y for b in boxes)
    return Box(x, y, max(b.right for b in boxes) - x, max(b.bottom for b in boxes) - y)


def _centre_inside(box: Box, region: Box) -> bool:
    cx, cy = box.x + box.w / 2, box.y + box.h / 2
    return region.x <= cx <= region.right and region.y <= cy <= region.bottom


def _mostly_overlaps(a: Box, b: Box) -> bool:
    """Does the overlap cover at least half of the smaller box?"""
    w = min(a.right, b.right) - max(a.x, b.x)
    h = min(a.bottom, b.bottom) - max(a.y, b.y)
    return w > 0 and h > 0 and w * h >= 0.5 * min(a.w * a.h, b.w * b.h)
