"""Stage 1: find the lines of text. No model; ~50 ms for a 1920x1200 screen.

Screen text is sharp and horizontal, so classic image processing is enough (and beat
a neural detector here, both in speed and accuracy):
edges -> smeared horizontally so a line's letters join up -> connected components,
and every component of text-like size is one line.

Two refinements, both from text that was being missed:
- faint text (grey hints, map labels) is below a threshold that suits the rest of
  the screen, so a second, more sensitive pass looks for it where nothing was found;
- tightly spaced lines touch and come out as one block, which tesseract can't read
  as a line, so blocks taller than a line are split at the gaps between lines.
"""

from __future__ import annotations

import cv2
import numpy as np

from .models import Box

# Sizes in px at 96 dpi; they're multiplied by `scale` for HiDPI screens.
LETTER_GAP = 9          # letters/words closer than this belong to the same line box
MIN_TEXT_HEIGHT = 6
MAX_TEXT_HEIGHT = 120
MIN_WIDTH = 6
MIN_FILL = 0.15         # ink coverage of the box; less = a frame, outline or separator
FAINT = 0.3             # the second pass's edge threshold, as a fraction of the first's
FAINT_MIN = 8           # ... but never below this (noise)
TALL = 1.6              # boxes taller than this many typical lines get split
GAP_INK = 0.12          # a row with less ink than this (of the busiest row) is a gap


def detect_lines(gray: np.ndarray, scale: float = 1.0) -> list[Box]:
    """Bounding boxes of the text lines in a grayscale image, top to bottom."""
    edges = cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8))
    threshold, ink = cv2.threshold(edges, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    boxes = _components(ink, scale)

    # faint text, where nothing was found yet
    _, faint = cv2.threshold(edges, max(FAINT_MIN, FAINT * threshold), 255, cv2.THRESH_BINARY)
    found = np.zeros_like(ink)
    for b in boxes:
        found[b.y:b.bottom, b.x:b.right] = 255
    faint[cv2.dilate(found, np.ones((5, 5), np.uint8)) > 0] = 0
    boxes += _components(faint, scale)
    ink = np.maximum(ink, faint)

    if boxes:
        heights = sorted(b.h for b in boxes)
        line_height = heights[len(heights) // 2]
        boxes = [part for b in boxes for part in _split_tall(ink, b, line_height, scale)]
    boxes.sort(key=lambda b: (b.y, b.x))
    return boxes


def _components(ink: np.ndarray, scale: float) -> list[Box]:
    gap = max(3, round(LETTER_GAP * scale))
    joined = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (gap, 1)))
    _, _, stats, _ = cv2.connectedComponentsWithStats(joined, connectivity=8)
    boxes = []
    for x, y, w, h, area in stats[1:]:  # [0] is the background
        if not MIN_TEXT_HEIGHT * scale <= h <= MAX_TEXT_HEIGHT * scale or w < MIN_WIDTH * scale:
            continue
        if area < MIN_FILL * w * h:
            continue
        boxes.append(Box(int(x), int(y), int(w), int(h)))
    return boxes


def _split_tall(ink: np.ndarray, box: Box, line_height: int, scale: float) -> list[Box]:
    """A box several lines tall -> one box per line (split at the rows with little ink)."""
    if box.h < TALL * line_height:
        return [box]
    rows = ink[box.y:box.bottom, box.x:box.right].sum(axis=1)
    inked = np.append(rows > GAP_INK * rows.max(), False)
    parts, start = [], None
    for r, on in enumerate(inked):
        if on and start is None:
            start = r
        elif not on and start is not None:
            if r - start >= MIN_TEXT_HEIGHT * scale:
                cols = np.flatnonzero(ink[box.y + start:box.y + r, box.x:box.right].any(axis=0))
                parts.append(Box(box.x + int(cols[0]), box.y + start, int(cols[-1] - cols[0] + 1), r - start))
            start = None
    return parts if len(parts) > 1 else [box]
