import pytest

from screen_text_ocr.models import Box, Word
from screen_text_ocr.recognise import deal, is_icon


def word(text, confidence, w=60, h=14):
    return Word(text, Box(0, 0, w, h), confidence, line=0)


@pytest.mark.parametrize("w", [
    word("®", 60, 16, 16),
    word("(33)", 61, 30, 30),        # an icon read as text
    word("lo}", 41, 14, 15),
    word("apes", 4, 51, 8),          # anything this unsure
])
def test_icons_are_dropped(w):
    assert is_icon(w)


@pytest.mark.parametrize("w", [
    word("Settings", 60),
    word("HOTIFICATIONS", 33, 185, 17),  # a misread, but real text
    word("Plan", 60, 34, 14),
    word("x", 95, 8, 8),                  # confident: kept whatever its shape
    word("AM", 85, 24, 11),
])
def test_text_is_kept(w):
    assert not is_icon(w)


def test_known_loss_short_unsure_capitals_look_like_icons():
    # "FRO" in "FRO — Lean Lang": short, squarish and unsure. Accepted, as loosening
    # the rule brings back icon junk.
    assert is_icon(word("FRO", 55, 27, 11))


def test_lines_are_dealt_out_in_reading_order():
    order = [5, 3, 0, 1, 2, 4, 6, 7, 8, 9, 10, 11]
    jobs = deal(order, workers=3)
    assert jobs == [[5, 1, 6, 9], [3, 2, 7, 10], [0, 4, 8, 11]]  # each worker reads top-down


def test_deal_does_not_start_a_worker_per_line():
    assert deal([0, 1, 2], workers=8) == [[0, 1, 2]]
    assert deal([], workers=8) == []
