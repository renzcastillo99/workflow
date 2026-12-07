"""Writes a 2-page synthetic scan (8 cards + 6 cards) to the path given as argv[1]."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from make_sample import make_page, page_to_pdf_bytes  # noqa: E402

p1, _ = make_page(bg="gray", rows=4, seed=1)
p2, _ = make_page(bg="black", rows=3, seed=2)
open(sys.argv[1], "wb").write(page_to_pdf_bytes(p1, p2))
