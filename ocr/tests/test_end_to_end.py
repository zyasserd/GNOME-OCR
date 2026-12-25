"""Renders a small fake screen and reads it back. Needs tesseract (with $TESSDATA_PREFIX)
and a font ($SCREEN_TEXT_TEST_FONT); skipped without them."""

import json
import os
import shutil
import signal
import subprocess
import sys
import time

import numpy as np
import pytest

PIL = pytest.importorskip("PIL")
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

FONT = os.environ.get("SCREEN_TEXT_TEST_FONT")
pytestmark = pytest.mark.skipif(not (FONT and shutil.which("tesseract")), reason="needs tesseract and a font")

SIDEBAR = ["Settings", "Downloads"]
PAGE = ["Password reset email", "Enroll in multi-factor authentication"]


def fake_screen() -> Image.Image:
    """Dark UI: a sidebar and a page, 15 px text, like a 1x screen."""
    image = Image.new("RGB", (900, 300), (30, 30, 36))
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(FONT, 15)
    for i, text in enumerate(SIDEBAR):
        draw.text((20, 40 + 40 * i), text, font=font, fill=(230, 230, 230))
    for i, text in enumerate(PAGE):
        draw.text((300, 50 + 22 * i), text, font=font, fill=(200, 200, 200))
    return image


def run(args, stdin=b""):
    return subprocess.run([sys.executable, "-m", "screen_text_ocr", *args],
                          input=stdin, capture_output=True, check=True).stdout.decode()


def words_of(tsv: str) -> list[str]:
    """The words in reading order (they're printed as they're recognised)."""
    rows = [row.split("\t") for row in tsv.splitlines()]
    return [r[7] for r in sorted(rows, key=lambda r: (int(r[1]), int(r[2])))]


def test_reads_an_image_file_in_reading_order(tmp_path):
    path = tmp_path / "screen.png"
    fake_screen().save(path)
    out = run(["--image", str(path)])
    assert words_of(out) == " ".join(SIDEBAR + PAGE).split()

    rows = [row.split("\t") for row in out.splitlines()]
    page_paragraphs = {r[0] for r in rows if r[7] in " ".join(PAGE).split()}
    assert len(page_paragraphs) == 1, "the two page lines form one paragraph"


def test_reads_gdkpixbuf_style_raw_pixels():
    rgba = np.asarray(fake_screen().convert("RGBA"))
    height, width, _ = rgba.shape
    stride = width * 4 + 16  # padded rows, last row unpadded (like GdkPixbuf)
    rows = [row.tobytes() + b"\0" * 16 for row in rgba]
    rows[-1] = rows[-1][:-16]
    out = run(["--raw", str(width), str(height), str(stride), "4"], b"".join(rows))
    assert words_of(out) == " ".join(SIDEBAR + PAGE).split()


def test_sigterm_stops_cleanly(tmp_path):
    big = tmp_path / "big.png"
    screen = fake_screen()
    tiled = Image.new("RGB", (900, 300 * 12))
    for k in range(12):
        tiled.paste(screen, (0, 300 * k))
    tiled.save(big)

    env = dict(os.environ, XDG_RUNTIME_DIR=str(tmp_path))
    proc = subprocess.Popen([sys.executable, "-m", "screen_text_ocr", "--image", str(big)],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    # wait for the first word rather than a fixed delay: by then the SIGTERM handler is
    # installed and recognition is under way (a fixed sleep raced start-up on busy builders)
    assert proc.stdout.readline()
    proc.send_signal(signal.SIGTERM)
    proc.stdout.read()
    assert proc.wait(timeout=10) in (0, 128 + signal.SIGTERM)
    assert not [p for p in tmp_path.iterdir() if p.name.startswith("screen-text-")], \
        "temporary crops are removed"


def test_bad_input_is_an_error_not_a_traceback(tmp_path):
    proc = subprocess.run([sys.executable, "-m", "screen_text_ocr", "--image", str(tmp_path / "nope.png")],
                          capture_output=True)
    assert proc.returncode == 1
    assert b"can't read" in proc.stderr and b"Traceback" not in proc.stderr


def test_words_are_printed_as_they_are_recognised(tmp_path):
    """The first words come out well before the last ones.

    Timed from the first line, not from launch: interpreter start-up and detection
    vary a lot on a busy machine and say nothing about streaming. Buffered output
    would arrive in one burst; streamed output is spread over the recognition time."""
    path = tmp_path / "big.png"
    screen = fake_screen()
    tiled = Image.new("RGB", (900, 300 * 8))
    for k in range(8):
        tiled.paste(screen, (0, 300 * k))
    tiled.save(path)
    proc = subprocess.Popen([sys.executable, "-m", "screen_text_ocr", "--image", str(path), "--workers", "2"],
                            stdout=subprocess.PIPE)
    arrivals = [time.monotonic() for _ in iter(proc.stdout.readline, b"")]
    assert proc.wait() == 0
    assert len(arrivals) >= 8
    assert arrivals[-1] - arrivals[0] > 0.05


def test_region_reads_only_that_region_harder(tmp_path):
    """Faint, tiny text that the whole-screen pass may miss is read inside a region."""
    image = Image.new("RGB", (600, 200), (40, 60, 110))
    draw = ImageDraw.Draw(image)
    draw.text((50, 40), "North Atlantic Ocean", font=ImageFont.truetype(FONT, 9), fill=(80, 100, 150))
    draw.text((50, 140), "Elsewhere", font=ImageFont.truetype(FONT, 15), fill=(230, 230, 230))
    path = tmp_path / "map.png"
    image.save(path)
    out = run(["--image", str(path), "--region", "40", "30", "200", "30"])
    assert words_of(out) == ["North", "Atlantic", "Ocean"]


def test_text_inside_a_box_is_not_read_twice(tmp_path):
    image = Image.new("RGB", (500, 120), (255, 255, 255))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((20, 20, 300, 60), radius=18, outline=(120, 120, 120), width=2)
    draw.text((40, 30), "Scroll for more items", font=ImageFont.truetype(FONT, 15), fill=(20, 20, 20))
    path = tmp_path / "pill.png"
    image.save(path)
    words = words_of(run(["--image", str(path)]))
    assert len(words) == len(set(words))


def test_qr_codes_are_decoded_and_their_pattern_is_not_read_as_text(tmp_path):
    import cv2
    screen = np.asarray(fake_screen())[:, :, ::-1].copy()  # BGR
    qr = cv2.resize(cv2.QRCodeEncoder.create().encode("https://example.com/qr\tand a tab"), None,
                    fx=4, fy=4, interpolation=cv2.INTER_NEAREST)
    qr = cv2.copyMakeBorder(qr, 12, 12, 12, 12, cv2.BORDER_CONSTANT, value=255)
    screen = cv2.copyMakeBorder(screen, 0, qr.shape[0], 0, 0, cv2.BORDER_CONSTANT, value=(30, 30, 36))
    screen[300:300 + qr.shape[0], 600:600 + qr.shape[1]] = cv2.cvtColor(qr, cv2.COLOR_GRAY2BGR)
    path = tmp_path / "qr.png"
    cv2.imwrite(str(path), screen)

    rows = [row.split("\t") for row in run(["--image", str(path)]).splitlines()]
    codes = [r for r in rows if r[0] == "qr"]
    assert len(codes) == 1 and json.loads(codes[0][7]) == "https://example.com/qr\tand a tab"
    x, y, w, h = map(int, codes[0][2:6])
    assert 600 <= x and x + w <= 600 + qr.shape[1] and 300 <= y
    text = [r for r in rows if r[0] != "qr"]
    assert all(not (x <= int(r[2]) <= x + w and y <= int(r[3]) <= y + h) for r in text), "no junk from the pattern"
    assert words_of("\n".join("\t".join(r) for r in text)) == " ".join(SIDEBAR + PAGE).split()
