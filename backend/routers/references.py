"""Master reference library (SOR / DSR / SSR items) — version-controlled rates with
effective dates. Bulk import parses spreadsheets with the same parser as document intake."""

import re
import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile

from lib.authz import require
from lib.calc import money
from lib.db import db
from lib.doc_extract import _xlsx_csv_items
from models.erp import BulkIds, ReferenceItem, ReferenceItemCreate, ReferenceItemPatch, clean

router = APIRouter()


@router.get("/references")
async def list_references(
    search: str = "",
    source: str = "",
    department: str = "",
    zero_rate: bool = False,
    limit: int = Query(300, le=5000),
    user: dict[str, Any] = Depends(require("reference:read")),
):
    query: dict[str, Any] = {}
    if zero_rate:
        query["is_heading"] = {"$ne": True}
        query["active"] = {"$ne": False}
        query["$and"] = [{"$or": [{"base_rate": {"$lte": 0}}, {"base_rate": None}]}]
    if source:
        query["source"] = source
    if department:
        # items without a department are common to all departments
        query["department"] = {"$in": [department, ""]}
    if search.strip():
        rx = {"$regex": re.escape(search.strip()[:100]), "$options": "i"}
        query["$or"] = [{"description": rx}, {"item_code": rx}, {"category": rx}]
    rows = await db.reference_items.find(query).sort([("source", 1), ("item_code", 1)]).to_list(limit)
    return await with_hierarchy([clean(r) for r in rows])


async def with_hierarchy(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Adds level + full_description (parent chain → item) so estimates show the parent text with sub-items."""
    sources = list({r.get("source", "") for r in rows})
    index = {(r["source"], r["item_code"]): r async for r in db.reference_items.find(
        {"source": {"$in": sources}}, {"_id": 0, "source": 1, "item_code": 1, "parent_code": 1, "description": 1})}
    for r in rows:
        chain, seen, cur = [], set(), r.get("parent_code", "")
        while cur and cur not in seen and len(chain) < 6:
            seen.add(cur)
            p = index.get((r.get("source", ""), cur))
            if not p:
                break
            chain.insert(0, str(p.get("description", "")).strip())
            cur = p.get("parent_code", "")
        r["level"] = len(chain) + 1
        r["full_description"] = " — ".join([*chain, str(r.get("description", "")).strip()])
    return rows


@router.get("/references/sources")
async def reference_sources(user: dict[str, Any] = Depends(require("reference:read"))):
    return await db.reference_items.distinct("source")


@router.post("/references", response_model=ReferenceItem)
async def create_reference(body: ReferenceItemCreate, user: dict[str, Any] = Depends(require("reference:write"))):
    if not body.item_code.strip() or not body.description.strip():
        raise HTTPException(status_code=422, detail="Item code and description are required")
    if await db.reference_items.find_one({"item_code": body.item_code.strip(), "source": body.source}):
        raise HTTPException(status_code=409, detail="An item with this code already exists in this schedule")
    if body.parent_code and not await db.reference_items.find_one({"item_code": body.parent_code.strip(), "source": body.source}):
        raise HTTPException(status_code=422, detail="Parent item code not found in this schedule")
    doc = body.model_dump()
    doc["id"] = str(uuid.uuid4())
    doc["parent_code"] = body.parent_code.strip()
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
    if "parent_code" in updates:
        pc = updates["parent_code"].strip()
        updates["parent_code"] = pc
        if pc:
            if pc == ref["item_code"]:
                raise HTTPException(status_code=422, detail="An item cannot be its own parent")
            cur, hops = pc, 0
            while cur and hops < 10:
                parent = await db.reference_items.find_one({"item_code": cur, "source": ref.get("source", "")})
                if not parent:
                    raise HTTPException(status_code=422, detail=f"Parent '{cur}' not found in {ref.get('source', '')}")
                if parent["item_code"] == ref["item_code"]:
                    raise HTTPException(status_code=422, detail="That would create a loop in the hierarchy")
                cur, hops = parent.get("parent_code", ""), hops + 1
    if updates.get("unit") is not None:
        updates["unit"] = updates["unit"].strip()
    if "hierarchy_level" in updates and updates["hierarchy_level"] not in ("chapter", "main", "sub", "nested"):
        raise HTTPException(status_code=422, detail="Unknown hierarchy level")
    if "validation_status" in updates and updates["validation_status"] not in ("verified", "warning", "error"):
        raise HTTPException(status_code=422, detail="Unknown validation status")
    if updates.get("hierarchy_level") == "chapter":
        updates["is_heading"] = True
    new_code = (updates.pop("item_code", None) or "").strip()
    if new_code and new_code != ref["item_code"]:
        if await db.reference_items.find_one({"item_code": new_code, "source": ref.get("source", ""), "id": {"$ne": item_id}}):
            raise HTTPException(status_code=409, detail=f"Item code {new_code} already exists in this schedule")
        updates["item_code"] = new_code
        await db.reference_items.update_many({"source": ref.get("source", ""), "parent_code": ref["item_code"]},
                                             {"$set": {"parent_code": new_code}})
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
    changes = ", ".join(f"{k}={v}" for k, v in updates.items() if k not in ("rate_history",))
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"], "user_name": user["name"],
        "action": "update", "entity": "reference_item", "entity_id": item_id,
        "summary": f"SOR {ref.get('source', '')} {ref['item_code']}: {changes[:200]}",
    })
    fresh = await db.reference_items.find_one({"id": item_id})
    return (await with_hierarchy([clean(fresh)]))[0]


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
    tpl = _template_rows(df)
    if tpl is not None:
        os.unlink(tmp_path)
        return await _import_template(tpl, source, effective_from, file.filename or "", user)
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
        if not str(r.get("unit", "")).strip() and not r.get("is_heading"):
            add(r, "critical", "Unit missing — exact matching impossible")
        if float(r.get("base_rate") or 0) <= 0 and not r.get("is_heading"):
            add(r, "high", "Rate is zero or missing")
        if r.get("parent_code") and (r.get("source", ""), str(r["parent_code"]).strip().lower()) not in seen:
            add(r, "critical", f"Parent code '{r['parent_code']}' not found")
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
        out.append({"base_id": x["id"] if x else "", "target_id": y["id"] if y else "",
                    "item_code": r["item_code"], "description": r.get("description", ""), "unit": r.get("unit", ""),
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


# ------------------------------------------------------------ SOR upload format (template) + hierarchical import

TEMPLATE_COLS = ["Department", "SOR Name", "Year", "Version", "Chapter", "Item Code", "Parent Code",
                 "Description", "Unit", "Rate", "Specification"]


@router.get("/references/template.xlsx")
async def sor_template(user: dict[str, Any] = Depends(require("reference:read"))):
    import io

    from fastapi.responses import StreamingResponse
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = "SOR Data"
    ws.append(TEMPLATE_COLS)
    sample = [
        ["Building", "DSR 2025", "2025", "1.0", "2 - Earth Work", "2.8", "", "Earth work in excavation by mechanical means (Hydraulic excavator) including disposal of excavated earth, lead up to 50 m and lift up to 1.5 m", "", "", "Heading row: leave Unit & Rate empty"],
        ["Building", "DSR 2025", "2025", "1.0", "2 - Earth Work", "2.8.1", "2.8", "All kinds of soil", "cum", "285.00", ""],
        ["Building", "DSR 2025", "2025", "1.0", "2 - Earth Work", "2.8.2", "2.8", "Ordinary rock", "cum", "462.50", ""],
        ["Building", "DSR 2025", "2025", "1.0", "5 - RCC", "5.1", "", "Providing and laying in position specified grade of reinforced cement concrete, excluding the cost of centering, shuttering, finishing and reinforcement", "", "", ""],
        ["Building", "DSR 2025", "2025", "1.0", "5 - RCC", "5.1.1", "5.1", "All works up to plinth level", "", "", "Sub-heading (has children)"],
        ["Building", "DSR 2025", "2025", "1.0", "5 - RCC", "5.1.1.1", "5.1.1", "1:1.5:3 (1 cement : 1.5 coarse sand : 3 graded stone aggregate 20 mm nominal size)", "cum", "7450.00", ""],
        ["Building", "DSR 2025", "2025", "1.0", "5 - RCC", "5.1.1.2", "5.1.1", "1:2:4 (1 cement : 2 coarse sand : 4 graded stone aggregate 20 mm nominal size)", "cum", "6870.00", ""],
    ]
    for r in sample:
        ws.append(r)
    head = PatternFill("solid", fgColor="0B132B")
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = head
    for row in ws.iter_rows(min_row=2):
        if not row[8].value:
            for c in row:
                c.font = Font(bold=True)
        row[7].alignment = Alignment(wrap_text=True, vertical="top")
    for col, w in zip("ABCDEFGHIJK", [12, 12, 7, 8, 16, 11, 11, 70, 8, 11, 28]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"
    guide = wb.create_sheet("How to fill")
    for line in [
        ["SOR upload format — rules"],
        ["1. Keep the header row exactly as in 'SOR Data'. One row per item; Department, SOR Name, Year, Version may repeat on every row."],
        ["2. Item Code must be unique within one SOR Name (e.g. 2.8.1)."],
        ["3. Parent Code = Item Code of the parent row. Leave empty for top-level items. If empty, the parent is guessed from the code (2.8.1 → 2.8) when that code exists."],
        ["4. Parent / heading rows: fill Description only — leave Unit and Rate empty. They show in estimates as the lead text of their sub-items."],
        ["5. Payable items (leaves): Unit and Rate are required. Rate in ₹ without commas or currency symbols (e.g. 7450.00)."],
        ["6. Parent rows must appear before (above) their children or anywhere in the same file."],
        ["7. Items that already exist (same SOR Name + Item Code) are skipped, never overwritten. Use the rate edit / version option in the app to revise rates."],
        ["8. Rows with zero / missing rate that are not headings are imported and listed on the SOR page → Zero-rate verification for correction."],
        ["9. Save as .xlsx (or .csv with the same columns) and upload via 'Import schedule'."],
    ]:
        guide.append(line)
    guide.column_dimensions["A"].width = 140
    guide["A1"].font = Font(bold=True, size=13)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": 'attachment; filename="SOR_upload_format.xlsx"'})


def _template_rows(df: Any) -> list[dict[str, str]] | None:
    """If the sheet uses the template header, return rows as dicts keyed by template column; else None."""
    norm = lambda v: re.sub(r"[^a-z]", "", str(v).lower())  # noqa: E731
    want = {norm(c): c for c in TEMPLATE_COLS}
    for h in range(min(10, len(df))):
        header = [norm(v) for v in df.iloc[h].tolist()]
        if "itemcode" in header and "description" in header:
            cols = {i: want[n] for i, n in enumerate(header) if n in want}
            out = []
            for _, row in df.iloc[h + 1:].iterrows():
                d = {cols[i]: str(v).strip() for i, v in enumerate(row.tolist()) if i in cols}
                if any(d.values()):
                    out.append(d)
            return out
    return None


async def _import_template(rows: list[dict[str, str]], fallback_source: str, effective_from: str, filename: str,
                           user: dict[str, Any]) -> dict[str, Any]:
    eff = effective_from or datetime.now().strftime("%Y-%m-%d")
    imported, skipped, warnings = 0, 0, []
    codes_in_file = {(r.get("SOR Name") or fallback_source, r.get("Item Code", "")) for r in rows}
    for n, r in enumerate(rows, start=2):
        code, desc = r.get("Item Code", "").strip(), r.get("Description", "").strip()
        src = r.get("SOR Name", "").strip() or fallback_source
        if not code or not desc:
            skipped += 1
            warnings.append(f"Row {n}: Item Code and Description are required")
            continue
        if await db.reference_items.find_one({"item_code": code, "source": src}):
            skipped += 1
            warnings.append(f"Row {n}: {code} already exists in {src} — skipped")
            continue
        unit = r.get("Unit", "").strip()
        raw_rate = re.sub(r"[^0-9.\-]", "", r.get("Rate", ""))
        try:
            rate = money(float(raw_rate)) if raw_rate else 0.0
        except ValueError:
            rate, _ = 0.0, warnings.append(f"Row {n}: rate '{r.get('Rate')}' is not a number — set to 0")
        heading = not unit and not rate
        parent = r.get("Parent Code", "").strip()
        if not parent and "." in code:
            guess = code.rsplit(".", 1)[0]
            if (src, guess) in codes_in_file or await db.reference_items.find_one({"item_code": guess, "source": src}):
                parent = guess
        if parent and (src, parent) not in codes_in_file and not await db.reference_items.find_one({"item_code": parent, "source": src}):
            warnings.append(f"Row {n}: parent {parent} for {code} not found")
        if not heading and (not unit or rate <= 0):
            warnings.append(f"Row {n}: {code} has {'no unit' if not unit else 'zero rate'} — check in Zero-rate verification")
        await db.reference_items.insert_one({
            "id": str(uuid.uuid4()), "item_code": code, "description": desc, "specification": r.get("Specification", ""),
            "unit": unit, "base_rate": rate, "source": src, "category": r.get("Chapter", "") or "Imported",
            "department": r.get("Department", ""), "chapter": r.get("Chapter", ""), "year": r.get("Year", ""),
            "authority": src, "effective_from": eff, "version": r.get("Version", "") or "1.0", "parent_code": parent,
            "is_heading": heading, "active": True,
            "rate_history": [{"rate": rate, "effective_from": eff, "changed_by": user["name"], "changed_at": datetime.now().isoformat()}],
            "created_at": datetime.now().replace(tzinfo=None),
        })
        imported += 1
    await db.reference_imports.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "file_name": filename, "source": "Template import",
        "processed": len(rows), "imported": imported, "skipped": skipped, "warnings": len(warnings), "by": user["name"],
        "notes": "; ".join(warnings[:5]) + (f" … +{len(warnings) - 5} more" if len(warnings) > 5 else ""),
    })
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"], "user_name": user["name"],
        "action": "import", "entity": "reference_items", "entity_id": filename,
        "summary": f"Template import {filename}: {imported} imported, {skipped} skipped, {len(warnings)} warnings",
    })
    return {"imported": imported, "skipped": skipped, "total_parsed": len(rows), "warnings": warnings[:50]}


@router.post("/references/bulk-delete")
async def bulk_delete_references(body: BulkIds, user: dict[str, Any] = Depends(require("reference:write"))):
    """Soft delete (active=False) of selected SOR items — removed from library/picker, kept for audit."""
    ids = list({i for i in body.ids if i})[:5000]
    if not ids:
        raise HTTPException(status_code=422, detail="Select at least one item")
    res = await db.reference_items.update_many({"id": {"$in": ids}, "active": {"$ne": False}},
                                               {"$set": {"active": False, "deleted_by": user["name"], "deleted_at": datetime.now().replace(tzinfo=None)}})
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"], "user_name": user["name"],
        "action": "delete", "entity": "reference_items", "entity_id": "bulk",
        "summary": f"Deleted {res.modified_count} SOR items (soft)",
    })
    return {"deleted": res.modified_count}
