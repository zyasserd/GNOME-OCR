"""Fast OCR for screenshots: OpenCV finds the text lines, parallel tesseract reads them."""

from importlib.metadata import PackageNotFoundError, version

from .models import Box, QrCode, Word
from .pipeline import read_region, read_screen
from .recognise import Tesseract

try:
    __version__ = version("screen-text-ocr")
except PackageNotFoundError:  # running from a source checkout
    __version__ = "dev"

__all__ = ["Box", "QrCode", "Tesseract", "Word", "read_region", "read_screen"]
