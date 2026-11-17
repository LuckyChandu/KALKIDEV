"""Criterion: Delete selected SOR items (soft delete) via POST /api/references/bulk-delete.

- Admin (reference:write) can create throwaway items and soft-delete them; deleted=n returned.
- Deleted items disappear from the default (active) list.
- Non-writer role (je@buildcorp.in) gets 403 on the endpoint.
- Empty ids -> 422.
"""

import uuid

import httpx
import pytest

from .conftest import api_url

ADMIN = {"email": "admin@buildcorp.in", "password": "Build@2026"}
JE = {"email": "je@buildcorp.in", "password": "Build@2026"}


def _login(creds):
    c = httpx.Client(base_url=api_url(), timeout=30.0)
    r = c.post("/auth/login", json=creds)
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def admin_client():
    c = _login(ADMIN)
    yield c
    c.close()


@pytest.fixture
def je_client():
    c = _login(JE)
    yield c
    c.close()


def _make_item(client, suffix):
    code = f"tscheck-sor-{suffix}"
    body = {
        "item_code": code,
        "description": f"QA throwaway item {suffix}",
        "unit": "cum",
        "base_rate": 100.0,
        "source": "QA TEST SOR",
        "chapter": "QA Chapter",
    }
    r = client.post("/references", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_bulk_delete_happy_path(admin_client):
    suffix = uuid.uuid4().hex[:8]
    it1 = _make_item(admin_client, f"{suffix}-a")
    it2 = _make_item(admin_client, f"{suffix}-b")
    ids = [it1["id"], it2["id"]]

    r = admin_client.post("/references/bulk-delete", json={"ids": ids})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["deleted"] == 2, data

    # Soft delete: item may still appear in the raw /references list (main register),
    # but must now be marked inactive (per spec: hidden from Chapter-wise items/tree/zero-rate,
    # not from the main register).
    r2 = admin_client.get("/references", params={"source": "QA TEST SOR", "limit": 5000})
    assert r2.status_code == 200
    by_id = {row["id"]: row for row in r2.json()}
    assert by_id[it1["id"]]["active"] is False
    assert by_id[it2["id"]]["active"] is False


def test_bulk_delete_forbidden_for_non_writer(admin_client, je_client):
    suffix = uuid.uuid4().hex[:8]
    it = _make_item(admin_client, f"{suffix}-c")

    r = je_client.post("/references/bulk-delete", json={"ids": [it["id"]]})
    assert r.status_code == 403, r.text

    # cleanup via admin so we don't leave active residue
    admin_client.post("/references/bulk-delete", json={"ids": [it["id"]]})


def test_bulk_delete_empty_ids_rejected(admin_client):
    r = admin_client.post("/references/bulk-delete", json={"ids": []})
    assert r.status_code == 422, r.text
