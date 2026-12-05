"""Stage 2: read the line crops with a few single-threaded tesseract processes in parallel.

On a whole screen, tesseract spends most of its time on page layout analysis. Given
one line at a time (`--psm 7`) it skips that, and the lines can be shared out across
processes. Each process reads a list of crops, so the model is loaded once per worker,
and prints each line's words as soon as it's read: they're streamed on as they come.
"""

from __future__ import annotations

import os
import selectors
import subprocess
import tempfile
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

import cv2
import numpy as np

from .models import Box, Word

CROP_PADDING = 4         # px of background around each line crop; tesseract wants some
SMALL_TEXT = 20          # px at 96 dpi: smaller lines are enlarged 2x (read much better)
LINES_PER_WORKER = 4     # don't start a process for fewer lines than this


@dataclass(frozen=True)
class Tesseract:
    """How to run tesseract. The model files are found through $TESSDATA_PREFIX."""

    executable: str = "tesseract"
    languages: str = "eng"
    dpi: int = 96
    workers: int = 8

    @property
    def scale(self) -> float:
        return self.dpi / 96


@dataclass(frozen=True)
class _Crop:
    box: Box        # the region of the image (line box + padding)
    zoom: int       # how much it was enlarged


def deal(order: Sequence[int], workers: int) -> list[list[int]]:
    """Deal the lines out like cards, in reading order, so every worker reads from the
    top down: the text then arrives top to bottom, and the work is about even."""
    n = max(1, min(workers, len(order) // LINES_PER_WORKER))
    return [list(order[k::n]) for k in range(n) if order[k::n]]


def is_icon(word: Word) -> bool:
    """Icons get read as 1-3 garbage characters ("®", "lo}", "(33)") in a squarish box."""
    if word.confidence >= 90:
        return False
    alnum = sum(c.isalnum() for c in word.text)
    if alnum == 0 or word.confidence < 20:
        return True
    squarish = word.box.w < 1.5 * word.box.h * alnum**0.5
    return alnum <= 3 and (word.confidence < 45 or (word.confidence < 80 and squarish))


def recognise(image: np.ndarray, boxes: Sequence[Box], tesseract: Tesseract,
              order: Sequence[int] | None = None) -> Iterator[Word]:
    """Words in the given line boxes of a BGR image, as they're read. Lines are read in
    `order` (default: as given), several at a time."""
    if not boxes:
        return
    order = list(range(len(boxes))) if order is None else list(order)
    height, width = image.shape[:2]
    small = SMALL_TEXT * tesseract.scale

    with tempfile.TemporaryDirectory(prefix="screen-text-", dir=os.environ.get("XDG_RUNTIME_DIR")) as tmp:
        crops = []
        for i, box in enumerate(boxes):
            crop = _Crop(box.padded(CROP_PADDING, width, height), 2 if box.h < small else 1)
            pixels = image[crop.box.y:crop.box.bottom, crop.box.x:crop.box.right]
            if crop.zoom > 1:
                pixels = cv2.resize(pixels, None, fx=crop.zoom, fy=crop.zoom, interpolation=cv2.INTER_CUBIC)
            cv2.imwrite(os.path.join(tmp, f"{i}.png"), pixels, [cv2.IMWRITE_PNG_COMPRESSION, 0])
            crops.append(crop)

        jobs = deal(order, tesseract.workers)
        procs: list[subprocess.Popen] = []
        try:
            for k, job in enumerate(jobs):
                procs.append(_start_worker(tesseract, tmp, k, job))
            yield from _stream(procs, jobs, crops)
            for k, proc in enumerate(procs):
                if proc.wait() != 0:
                    with open(os.path.join(tmp, f"err{k}.txt")) as f:
                        raise RuntimeError(f"tesseract exited with {proc.returncode}: {f.read().strip()}")
        finally:
            for proc in procs:  # on errors and SIGTERM: don't leave workers behind
                if proc.poll() is None:
                    proc.kill()
                proc.wait()
                proc.stdout.close()


def read_block(image: np.ndarray, tesseract: Tesseract) -> list[Word]:
    """Let tesseract find the text itself (`--psm 11`, sparse text): slow on a whole
    screen, but a last resort for a small region where the line detection found nothing.
    Words get line ids from tesseract's own layout, in its reading order."""
    ok, png = cv2.imencode(".png", image)
    cmd = [tesseract.executable, "stdin", "stdout", "-l", tesseract.languages,
           "--psm", "11", "--dpi", str(tesseract.dpi), "-c", "tessedit_create_tsv=1"]
    proc = subprocess.run(cmd, input=png.tobytes(), capture_output=True,
                          env=dict(os.environ, OMP_THREAD_LIMIT="1"))
    if proc.returncode != 0:
        raise RuntimeError(f"tesseract exited with {proc.returncode}: {proc.stderr.decode().strip()}")
    lines: dict[tuple[str, ...], int] = {}
    words = []
    for row in proc.stdout.decode("utf-8", "replace").splitlines():
        f = row.split("\t")
        if len(f) < 12 or f[0] != "5" or not f[11].strip():
            continue
        line = lines.setdefault(tuple(f[2:5]), len(lines))
        box = Box(int(f[6]), int(f[7]), int(f[8]), int(f[9]))
        words.append(Word(f[11].strip(), box, float(f[10]), line))
    return words


def _start_worker(tesseract: Tesseract, tmp: str, k: int, job: list[int]) -> subprocess.Popen:
    listing = os.path.join(tmp, f"list{k}.txt")
    with open(listing, "w") as f:
        f.write("".join(os.path.join(tmp, f"{i}.png") + "\n" for i in job))
    cmd = [tesseract.executable, listing, "stdout", "-l", tesseract.languages,
           "--psm", "7", "--dpi", str(tesseract.dpi), "-c", "tessedit_create_tsv=1"]
    with open(os.path.join(tmp, f"err{k}.txt"), "w") as err:
        # one thread each: the parallelism comes from the processes
        return subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=err,
                                env=dict(os.environ, OMP_THREAD_LIMIT="1"))


def _stream(procs: list[subprocess.Popen], jobs: list[list[int]], crops: list[_Crop]) -> Iterator[Word]:
    """Words from all workers' output as it arrives (tesseract flushes after each crop)."""
    with selectors.DefaultSelector() as selector:
        for k, proc in enumerate(procs):
            selector.register(proc.stdout, selectors.EVENT_READ, k)
        pending = [b""] * len(procs)
        while selector.get_map():
            for key, _ in selector.select():
                k = key.data
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    selector.unregister(key.fileobj)
                    rows, pending[k] = [pending[k]], b""
                else:
                    *rows, pending[k] = (pending[k] + chunk).split(b"\n")
                for row in rows:
                    word = _parse_row(row.decode("utf-8", "replace"), jobs[k], crops)
                    if word:
                        yield word


def _parse_row(row: str, job: list[int], crops: list[_Crop]) -> Word | None:
    """tesseract TSV: level page block par line word left top width height conf text.
    `page` is the position in the worker's list of crops."""
    f = row.split("\t")
    if len(f) < 12 or f[0] != "5" or not f[11].strip():
        return None
    line = job[int(f[1]) - 1]
    crop = crops[line]
    x, y, w, h = (int(v) / crop.zoom for v in f[6:10])
    box = Box(crop.box.x + round(x), crop.box.y + round(y), round(w), round(h))
    return Word(f[11].strip(), box, float(f[10]), line)
