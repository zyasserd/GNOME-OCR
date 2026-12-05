"""Reading order and paragraphs, from the line boxes alone."""

from __future__ import annotations

from collections.abc import Sequence

from .models import Box

MIN_GUTTER = 12          # px; a blank column at least this wide separates columns
GUTTER_LINE_HEIGHTS = 1.0
TABLE_ALIGNED = 0.7      # columns whose lines (each) mostly line up are a table: read row by row
WIDEST_ROWS = 0.7        # rows are cut only at the widest gaps (at least this x the widest)


def gaps(spans: Sequence[tuple[float, float]], min_gap: float) -> list[tuple[float, float]]:
    """(cut position, gap width) between groups of (start, end) spans >= min_gap apart."""
    cuts: list[tuple[float, float]] = []
    reach = None
    for start, end in sorted(spans):
        if reach is not None and start - reach >= min_gap:
            cuts.append(((reach + start) / 2, start - reach))
        reach = end if reach is None else max(reach, end)
    return cuts


def reading_order(boxes: Sequence[Box]) -> list[int]:
    """Indices of `boxes` in reading order (recursive XY-cut).

    Splits at blank columns first (a sidebar is read top to bottom before the page next
    to it), unless the columns line up row by row like a table; else at the widest blank
    rows (so a full-width header comes off first and the columns below it can be cut);
    and recurses into each part. What can't be cut is read row by row.
    """
    if not boxes:
        return []
    heights = sorted(b.h for b in boxes)
    gutter = max(MIN_GUTTER, GUTTER_LINE_HEIGHTS * heights[len(heights) // 2])
    return _xy_cut(boxes, list(range(len(boxes))), gutter)


def _xy_cut(boxes: Sequence[Box], idx: list[int], gutter: float) -> list[int]:
    if len(idx) <= 1:
        return idx
    for horizontal, min_gap in ((True, gutter), (False, 1)):
        def span(b: Box) -> tuple[int, int]:
            return (b.x, b.right) if horizontal else (b.y, b.bottom)

        found = gaps([span(boxes[i]) for i in idx], min_gap)
        if not found:
            continue
        widest = max(width for _, width in found)
        cuts = [c for c, width in found if horizontal or width >= WIDEST_ROWS * widest]
        parts: list[list[int]] = [[] for _ in range(len(cuts) + 1)]
        for i in idx:
            start, end = span(boxes[i])
            parts[sum((start + end) / 2 > c for c in cuts)].append(i)
        if horizontal and _is_table(boxes, parts):
            continue
        return [i for part in parts for i in _xy_cut(boxes, part, gutter)]
    return [i for row in rows(boxes, idx) for i in row]


def _aligned(boxes: Sequence[Box], column: list[int], other: list[int]) -> float:
    """The fraction of `column`'s lines that have a line of `other` beside them."""
    def beside(i: int) -> bool:
        centre = boxes[i].y + boxes[i].h / 2
        return any(boxes[j].y <= centre <= boxes[j].bottom for j in other)

    return sum(map(beside, column)) / len(column)


def _is_table(boxes: Sequence[Box], columns: list[list[int]]) -> bool:
    """Label/value rows ("Subtotal ...... E£1,225", a name and its price): read row by row.

    Every value has its label beside it, though not every label has a value (promo
    lines, section rows). That's the opposite of a sidebar next to dense text, where
    most lines of the page have nothing beside them. Two columns of text line up both
    ways; they're told apart from a table by the gap, narrower than their lines.
    """
    for left, right in zip(columns, columns[1:]):
        if _aligned(boxes, right, left) < TABLE_ALIGNED:
            return False
        if _aligned(boxes, left, right) >= TABLE_ALIGNED:
            widths = sorted(boxes[i].w for i in left)
            gap = min(boxes[i].x for i in right) - max(boxes[i].right for i in left)
            if gap < widths[len(widths) // 2]:
                return False
    return True


def rows(boxes: Sequence[Box], idx: Sequence[int]) -> list[list[int]]:
    """Group boxes into rows (by vertical overlap, not by top edge: a box on the same
    line can start a pixel higher), top to bottom, each row left to right."""
    result: list[list[int]] = []
    top = bottom = None
    for i in sorted(idx, key=lambda i: boxes[i].y + boxes[i].h / 2):
        b = boxes[i]
        if result and b.y + b.h / 2 <= bottom and top <= b.y + b.h / 2:
            result[-1].append(i)
            top, bottom = min(top, b.y), max(bottom, b.bottom)
        else:
            result.append([i])
            top, bottom = b.y, b.bottom
    return [sorted(row, key=lambda i: boxes[i].x) for row in result]


def paragraphs(boxes: Sequence[Box]) -> list[int]:
    """A paragraph id per box: lines right below each other, same left edge and height."""
    parent = list(range(len(boxes)))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    order = sorted(range(len(boxes)), key=lambda i: (boxes[i].y, boxes[i].x))
    for k, i in enumerate(order):
        a = boxes[i]
        for j in order[k + 1:]:
            b = boxes[j]
            if b.y > a.y + 2 * a.h:
                break
            if (a.y + 0.5 * a.h < b.y < a.y + 1.8 * a.h
                    and abs(b.x - a.x) < a.h and abs(b.h - a.h) < 0.35 * a.h):
                parent[root(j)] = root(i)
    return [root(i) for i in range(len(boxes))]
