"""Plain data passed between the pipeline stages."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Box:
    """An axis-aligned rectangle in image pixels."""

    x: int
    y: int
    w: int
    h: int

    @property
    def right(self) -> int:
        return self.x + self.w

    @property
    def bottom(self) -> int:
        return self.y + self.h

    def padded(self, pad: int, width: int, height: int) -> Box:
        """Grown by `pad` on every side, clipped to a width x height image."""
        x, y = max(0, self.x - pad), max(0, self.y - pad)
        return Box(x, y, min(width, self.right + pad) - x, min(height, self.bottom + pad) - y)


@dataclass(frozen=True)
class Word:
    """A recognised word. `line` indexes the detected line boxes; `paragraph` groups lines."""

    text: str
    box: Box
    confidence: float
    line: int
    paragraph: int = -1


@dataclass(frozen=True)
class QrCode:
    """A decoded QR code: its contents and where it is."""

    data: str
    box: Box
