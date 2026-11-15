"""Master reference library (SOR / DSR / SSR items) — version-controlled rates with
effective dates. Bulk import parses spreadsheets with the same parser as document intake."""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile

from lib.authz import require
from lib.calc import money
from lib.db import db
from lib.doc_extract import _xlsx_csv_items
from models.erp import ReferenceItem, ReferenceItemCreate, ReferenceItemPatch, clean

router = APIRouter()


@router.get("/references")
async def list_references(
    search: str = "",
    source: str = "",
    department: str = "",
    limit: int = Query(300, le=1000),
    user: dict[str, Any] = Depends(require("reference:read")),
):
    query: dict[str, Any] = {}
    if source:
        query["source"] = source
    if department:
        # items without a department are common to all departments
        query["department"] = {"$in": [department, ""]}
    if search.strip():
        rx = {"$regex": search.strip(), "$options": "i"}
        query["$or"] = [{"description": rx}, {"item_code": rx}, {"category": rx}]
    rows = await db.reference_items.find(query).sort([("source", 1), ("item_code", 1)]).to_list(limit)
    return [clean(r) for r in rows]


@router.get("/references/sources")
async def reference_sources(user: dict[str, Any] = Depends(require("reference:read"))):
    return await db.reference_items.distinct("source")


@router.post("/references", response_model=ReferenceItem)
async def create_reference(body: ReferenceItemCreate, user: dict[str, Any] = Depends(require("reference:write"))):
    if not body.item_code.strip() or not body.description.strip():
        raise HTTPException(status_code=422, detail="Item code and description are required")
    if await db.reference_items.find_one({"item_code": body.item_code.strip(), "source": body.source}):
        raise HTTPException(status_code=409, detail="An item with this code already exists in this schedule")
    doc = body.model_dump()
    doc["id"] = str(uuid.uuid4())
    doc["base_rate"] = money(doc["base_rate"])
    doc["effective_from"] = doc["effective_from"] or datetime.now().strftime("%Y-%m-%d")
    doc["version"] = "1.0"
    doc["active"] = True
    doc["rate_history"] = [{"rate": doc["base_rate"], "effective_from": doc["effective_from"], "changed_by": user["name"], "changed_at": datetime.now().isoformat()}]
    doc["created_at"] = datetime.now().replace(tzinfo=None)
    await db.reference_items.insert_one(dict(doc))
    return doc


@router.patch("/references/{item_id}", response_model=ReferenceItem)
async def patch_reference(item_id: str, body: ReferenceItemPatch, user: dict[str, Any] = Depends(require("reference:write"))):
    ref = await db.reference_items.find_one({"id": item_id})
    if not ref:
        raise HTTPException(status_code=404, detail="Reference item not found")
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if "base_rate" in updates and updates["base_rate"] != ref.get("base_rate"):
        updates["base_rate"] = money(updates["base_rate"])
        history = ref.get("rate_history", [])
        history.append({"rate": updates["base_rate"], "effective_from": datetime.now().strftime("%Y-%m-%d"), "changed_by": user["name"], "changed_at": datetime.now().isoformat()})
        updates["rate_history"] = history
        try:
            major = float(ref.get("version", "1.0"))
            updates["version"] = f"{major + 1:.1f}"
        except ValueError:
            updates["version"] = "1.1"
    await db.reference_items.update_one({"id": item_id}, {"$set": updates})
    fresh = await db.reference_items.find_one({"id": item_id})
    return clean(fresh)


@router.post("/references/import")
async def import_references(
    file: UploadFile,
    source: str = "Imported Schedule",
    effective_from: str = "",
    user: dict[str, Any] = Depends(require("reference:write")),
):
    ext = "." + (file.filename or "").lower().split(".")[-1]
    if ext not in (".xlsx", ".csv"):
        raise HTTPException(status_code=422, detail="Import requires an .xlsx or .csv file")
    content = await file.read()
    import io

    import pandas as pd

    if ext == ".csv":
        df = pd.read_csv(io.BytesIO(content), header=None, dtype=str).fillna("")
    else:
        df = pd.read_excel(io.BytesIO(content), header=None, dtype=str).fillna("")
    import tempfile, os

    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp.write(content)
        tmp_path = tmp.name
    try:
        items = _xlsx_csv_items(tmp_path, ext)
    finally:
        os.unlink(tmp_path)

    imported, skipped, errors = 0, 0, []
    eff = effective_from or datetime.now().strftime("%Y-%m-%d")
    for i, item in enumerate(items):
        if not item.get("description") or not item.get("unit"):
            skipped += 1
            continue
        code = str(item.get("item_code") or f"IMP-{i + 1:03d}")
        if await db.reference_items.find_one({"item_code": code, "source": source}):
            skipped += 1
            continue
        doc = {
            "id": str(uuid.uuid4()), "item_code": code, "description": item["description"],
            "unit": item["unit"], "base_rate": money(item.get("rate") or 0), "source": source,
            "category": "Imported", "effective_from": eff, "version": "1.0", "active": True,
            "specification": "", "rate_history": [{"rate": money(item.get("rate") or 0), "effective_from": eff, "changed_by": user["name"], "changed_at": datetime.now().isoformat()}],
            "created_at": datetime.now().replace(tzinfo=None),
        }
        await db.reference_items.insert_one(doc)
        imported += 1
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "import", "entity": "reference_items",
        "entity_id": source, "summary": f"Imported {imported} reference items from {file.filename} (skipped {skipped})",
    })
    return {"imported": imported, "skipped": skipped, "total_parsed": len(items)}
