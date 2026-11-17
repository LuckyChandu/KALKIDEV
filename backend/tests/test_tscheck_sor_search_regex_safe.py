"""Criterion: SOR search is regex-safe.

GET /api/references?search=(a+)+$ should return 200 quickly (catastrophic-backtracking pattern
must be escaped server-side, not compiled as a live regex).
"""

import time

import httpx
import pytest

from .conftest import api_url

ADMIN = {"email": "admin@buildcorp.in", "password": "Build@2026"}


@pytest.fixture
def admin_client():
    c = httpx.Client(base_url=api_url(), timeout=30.0)
    r = c.post("/auth/login", json=ADMIN)
    assert r.status_code == 200, r.text
    yield c
    c.close()


def test_search_evil_regex_is_escaped(admin_client):
    start = time.monotonic()
    r = admin_client.get("/references", params={"search": "(a+)+$"})
    elapsed = time.monotonic() - start
    assert r.status_code == 200, r.text
    assert isinstance(r.json(), list)
    # A live catastrophic regex would hang far longer than this on any non-trivial collection.
    assert elapsed < 10, f"search took {elapsed}s — possible unescaped regex"


def test_search_normal_term_still_works(admin_client):
    r = admin_client.get("/references", params={"search": "cum"})
    assert r.status_code == 200, r.text
    assert isinstance(r.json(), list)
