"""QR codes: found and decoded with OpenCV (~100 ms for a 1920x1200 screen, run in
parallel with the text recognition)."""

from __future__ import annotations

import cv2
import numpy as np

from .models import Box, QrCode


def find_qr_codes(gray: np.ndarray) -> list[QrCode]:
    """Every QR code that can be decoded, with its bounding box."""
    try:
        ok, data, points, _ = cv2.QRCodeDetectorAruco().detectAndDecodeMulti(gray)
    except cv2.error:
        return []
    if not ok:
        return []
    codes = []
    for text, corners in zip(data, points):
        if not text:
            continue  # found but not decodable
        xs, ys = corners[:, 0], corners[:, 1]
        x, y = int(xs.min()), int(ys.min())
        codes.append(QrCode(text, Box(x, y, int(xs.max()) - x, int(ys.max()) - y)))
    return codes
