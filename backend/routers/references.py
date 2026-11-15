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
    await db.reference_imports.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "file_name": file.filename or "",
        "source": source, "processed": len(items), "imported": imported, "skipped": skipped,
        "warnings": skipped, "by": user["name"], "notes": f"Effective from {eff}",
    })
    return {"imported": imported, "skipped": skipped, "total_parsed": len(items)}


# ------------------------------------------------------------ SOR master tools (validation, compare, history, backup)

@router.get("/references/validation")
async def validate_references(source: str = "", user: dict[str, Any] = Depends(require("reference:read"))):
    """Integrity audit: duplicate codes within a schedule, missing unit/chapter, zero rates, thin descriptions."""
    q: dict[str, Any] = {"active": {"$ne": False}}
    if source:
        q["source"] = source
    rows = await db.reference_items.find(q).to_list(20000)
    seen: dict[tuple[str, str], int] = {}
    for r in rows:
        k = (r.get("source", ""), str(r.get("item_code", "")).strip().lower())
        seen[k] = seen.get(k, 0) + 1
    issues = []

    def add(r: dict[str, Any], sev: str, msg: str) -> None:
        issues.append({"id": r["id"], "item_code": r.get("item_code", ""), "source": r.get("source", ""), "severity": sev,
                       "issue": msg, "snippet": str(r.get("description", ""))[:80]})

    for r in rows:
        if seen[(r.get("source", ""), str(r.get("item_code", "")).strip().lower())] > 1:
            add(r, "critical", "Duplicate item code in the same schedule")
        if not str(r.get("unit", "")).strip():
            add(r, "critical", "Unit missing — exact matching impossible")
        if float(r.get("base_rate") or 0) <= 0:
            add(r, "high", "Rate is zero or missing")
        if not str(r.get("chapter", "")).strip():
            add(r, "low", "Chapter not set")
        if len(str(r.get("description", "")).strip()) < 10:
            add(r, "medium", "Description too short")
    order = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    issues.sort(key=lambda i: (order[i["severity"]], i["source"], i["item_code"]))
    return {"checked": len(rows), "issues": issues,
            "counts": {k: sum(1 for i in issues if i["severity"] == k) for k in order}}


@router.get("/references/compare")
async def compare_editions(base: str, target: str, user: dict[str, Any] = Depends(require("reference:read"))):
    """Compare two SOR editions/sources item-by-item on item code."""
    from lib.calc import D

    a = {str(r["item_code"]).strip().lower(): r async for r in db.reference_items.find({"source": base})}
    b = {str(r["item_code"]).strip().lower(): r async for r in db.reference_items.find({"source": target})}
    out = []
    for code in sorted(set(a) | set(b)):
        x, y = a.get(code), b.get(code)
        br, tr = (money(x["base_rate"]) if x else None), (money(y["base_rate"]) if y else None)
        if x and y:
            diff = money(D(tr) - D(br))
            status = "same" if diff == 0 else "changed"
            pct = round(float(D(diff) / D(br) * 100), 2) if br else None
        else:
            diff, pct, status = None, None, ("added" if y else "removed")
        r = y or x
        out.append({"item_code": r["item_code"], "description": r.get("description", ""), "unit": r.get("unit", ""),
                    "base_rate": br, "target_rate": tr, "diff": diff, "pct": pct, "status": status,
                    "unit_changed": bool(x and y and str(x.get("unit", "")).lower() != str(y.get("unit", "")).lower())})
    return {"base": base, "target": target, "rows": out,
            "counts": {k: sum(1 for r in out if r["status"] == k) for k in ("changed", "same", "added", "removed")}}


@router.get("/references/imports")
async def import_history(user: dict[str, Any] = Depends(require("reference:read"))):
    rows = await db.reference_imports.find({}).sort("ts", -1).to_list(200)
    return [clean(r) for r in rows]


@router.get("/references/backup")
async def backup_references(user: dict[str, Any] = Depends(require("config:manage"))):
    from fastapi.responses import JSONResponse

    rows = [clean(r) for r in await db.reference_items.find({}).to_list(50000)]
    for r in rows:
        if isinstance(r.get("created_at"), datetime):
            r["created_at"] = r["created_at"].isoformat()
    payload = {"kind": "sor_backup", "version": 1, "exported_at": datetime.now().isoformat(), "count": len(rows), "items": rows}
    name = f"SOR_backup_{datetime.now():%Y%m%d_%H%M}.json"
    return JSONResponse(payload, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/references/restore")
async def restore_references(file: UploadFile, user: dict[str, Any] = Depends(require("config:manage"))):
    """Non-destructive restore: inserts items missing by (source, item_code); never overwrites or deletes."""
    import json

    try:
        data = json.loads(await file.read())
        items = data["items"] if data.get("kind") == "sor_backup" else None
    except Exception:
        items = None
    if not isinstance(items, list):
        raise HTTPException(status_code=422, detail="Not a valid SOR backup file")
    added = skipped = 0
    for it in items:
        if not it.get("item_code") or not it.get("unit") or not it.get("description"):
            skipped += 1
            continue
        if await db.reference_items.find_one({"item_code": it["item_code"], "source": it.get("source", "")}):
            skipped += 1
            continue
        doc = {k: v for k, v in it.items() if k != "_id"}
        doc["id"] = doc.get("id") or str(uuid.uuid4())
        if await db.reference_items.find_one({"id": doc["id"]}):
            doc["id"] = str(uuid.uuid4())
        doc["created_at"] = datetime.now().replace(tzinfo=None)
        await db.reference_items.insert_one(doc)
        added += 1
    await db.reference_imports.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "file_name": file.filename or "",
        "source": "Backup restore", "processed": len(items), "imported": added, "skipped": skipped,
        "warnings": 0, "by": user["name"], "notes": "Non-destructive restore (existing items kept)",
    })
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"], "user_name": user["name"],
        "action": "import", "entity": "reference_items", "entity_id": "restore",
        "summary": f"Restored {added} SOR items from backup {file.filename} (skipped {skipped} existing/invalid)",
    })
    return {"added": added, "skipped": skipped}
