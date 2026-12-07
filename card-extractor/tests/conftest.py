import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pytest


@pytest.fixture(autouse=True)
def _locator_off_by_default(monkeypatch):
    """The AI locator is a fallback; existing tests exercise the pure-OpenCV path. Tests of the locator
    switch it back on with monkeypatch.delenv('CARD_LOCATOR')."""
    monkeypatch.setenv("CARD_LOCATOR", "off")
