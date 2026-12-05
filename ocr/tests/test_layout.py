from screen_text_ocr.layout import gaps, paragraphs, reading_order
from screen_text_ocr.models import Box


def test_gaps_only_cuts_wide_enough_gaps():
    assert gaps([(0, 10), (12, 20), (40, 50)], min_gap=5) == [(30.0, 20)]
    assert gaps([(0, 10), (5, 30), (32, 40)], min_gap=5) == []  # overlapping spans
    assert gaps([], min_gap=5) == []


def test_sidebar_is_read_before_the_page_next_to_it():
    sidebar = [Box(0, y, 150, 14) for y in (0, 40, 80)]
    page = [Box(300, y, 600, 14) for y in (10, 30, 50)]
    boxes = [page[0], sidebar[0], page[1], sidebar[1], page[2], sidebar[2]]  # sorted by y
    order = [boxes[i] for i in reading_order(boxes)]
    assert order == sidebar + page


def test_rows_are_cut_before_columns_inside_them():
    header = Box(0, 0, 1000, 14)  # spans both columns: no gutter at the top level
    left, right = Box(0, 40, 200, 14), Box(600, 40, 200, 14)
    footer = Box(0, 80, 1000, 14)
    assert reading_order([footer, right, left, header]) == [3, 2, 1, 0]


def test_paragraphs_join_lines_directly_below_each_other():
    boxes = [
        Box(0, 0, 500, 14), Box(0, 20, 480, 14), Box(0, 40, 300, 14),  # a paragraph
        Box(0, 100, 500, 14),                                           # after a gap
        Box(600, 20, 100, 14),                                          # beside it
        Box(0, 120, 200, 30),                                           # bigger text
    ]
    para = paragraphs(boxes)
    assert para[0] == para[1] == para[2]
    assert len({para[0], para[3], para[4], para[5]}) == 4


def test_empty_input():
    assert reading_order([]) == []
    assert paragraphs([]) == []


def test_a_line_split_into_boxes_reads_left_to_right_even_if_misaligned():
    # "Your plan expires" + coloured "Wednesday, January 19" + "Get more time" with
    # slightly different tops, over another line
    line = [Box(0, 101, 130, 14), Box(140, 99, 290, 17), Box(440, 100, 100, 15)]
    below = Box(0, 125, 500, 14)
    boxes = [line[1], line[2], line[0], below]
    assert [boxes[i] for i in reading_order(boxes)] == [*line, below]


def test_label_value_rows_are_read_row_by_row():
    labels = [Box(0, y, 90, 14) for y in (0, 25, 50)]
    values = [Box(400, y, 80, 14) for y in (0, 25, 50)]
    boxes = labels + values
    assert [boxes[i] for i in reading_order(boxes)] == [labels[0], values[0], labels[1], values[1], labels[2], values[2]]


def test_text_columns_that_line_up_are_still_columns():
    left = [Box(0, y, 500, 14) for y in (0, 20, 40)]
    right = [Box(540, y, 500, 14) for y in (0, 20, 40)]
    boxes = left + right
    assert [boxes[i] for i in reading_order(boxes)] == left + right


def test_a_full_width_header_does_not_stop_the_columns_below_it():
    header = Box(0, 0, 1000, 20)
    sidebar = [Box(0, y, 150, 14) for y in (60, 100, 140)]
    page = [Box(300, y, 600, 14) for y in (60, 80, 100, 120)]
    boxes = [header, *sidebar, *page]
    assert [boxes[i] for i in reading_order(boxes)] == [header, *sidebar, *page]


def test_a_sparse_sidebar_beside_dense_text_is_not_a_table():
    sidebar = [Box(0, y, 120, 14) for y in (60, 100, 140)]
    page = [Box(300, y, 600, 14) for y in (60, 80, 100, 120, 140)]  # every sidebar item has a page line beside it
    boxes = sidebar + page
    assert [boxes[i] for i in reading_order(boxes)] == sidebar + page


def test_names_with_prices_beside_them_are_read_row_by_row():
    # product cards: a name with its price, then a promo line with nothing beside it
    name, price = Box(0, 0, 160, 14), Box(330, 0, 70, 14)
    promo = Box(0, 20, 200, 12)
    name2, price2 = Box(0, 60, 120, 14), Box(330, 60, 70, 14)
    boxes = [name, price, promo, name2, price2]
    assert [boxes[i] for i in reading_order(boxes)] == boxes
