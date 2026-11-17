"""SOR intelligent import: analyse an uploaded SOR file (PDF / XLSX / CSV), rule-based extraction into a
staging area (hierarchy 4 → 4.1 → 4.1.1(i), multi-line merge, strict rate sanitisation), per-row
validation (verified / warning / error), inline edits, and commit of approved rows into a SOR schedule.
Committed rows leave staging. Nothing in the master library is overwritten."""

import csv
import io
import os
import re
import uuid
from collections import Counter
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import StreamingResponse

from lib.authz import require
from lib.calc import money
from lib.db import db
from models.erp import BulkIds, SorCommitRequest, SorExtractRequest, SorMasterCreate, SorStagingPatch, clean

router = APIRouter()

UPLOAD_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "uploads", "sor")
UNITS = (r"cum|cu\.?\s?m|m3|sqm|sq\.?\s?m|m2|rmt|rm|r\.m|metre|meter|mtr|m|km|kg|kgs|quintal|qtl|mt|tonne|t|"
         r"nos?|no\.|number|each|ea|set|job|ls|l\.s\.|litre|ltr|lit|ha|hectare|sqft|cft|day|hour|hr|month|trip|point|pair")
CODE_RX = re.compile(r"^\s*(\d{1,3}(?:\.\d{1,3}){0,5})\s*(\((?:[ivxlcdm]+|[a-z]|\d{1,2})\))?\s*[.:\-)]?\s+(\S.*)$", re.I)
SUB_RX = re.compile(r"^\s*\(?((?:x{0,3})(?:ix|iv|v?i{0,3})|[a-h])\)\s+(\S.*)$", re.I)
CHAPTER_RX = re.compile(r"^\s*(chapter|section|part)\s*[-:]?\s*([0-9ivxlc]+)\b[\s.:\-]*(.*)$", re.I)
TAIL_RX = re.compile(r"^(.*?)\s*\b(" + UNITS + r")\.?\s+(?:₹|rs\.?|inr|[^\w\s.,])?\s*([\d,]+(?:\.\d{1,2})?|[\d,]*\.\d{1,2})\s*$", re.I)
NOISE_RX = re.compile(r"^\s*(page\s*\d+(\s*of\s*\d+)?|-?\s*\d{1,4}\s*-?|item\s*no\.?.*rate.*|s\.?\s*no\.?.*unit.*)\s*$", re.I)
LEVELS = {"chapter", "main", "sub", "nested"}


def _now() -> datetime:
    return datetime.now().replace(tzinfo=None)


def _rate(raw: str, strict: bool) -> tuple[float, str]:
    """Returns (rate, leftover). Strict mode strips ₹ / Rs. / commas; unparsable text is kept as leftover."""
    s = (raw or "").strip()
    if not s:
        return 0.0, ""
    if strict:
        s = re.sub(r"(₹|rs\.?|inr|/-)", "", s, flags=re.I).replace(",", "").strip()
    try:
        return money(float(s)), ""
    except ValueError:
        return 0.0, raw.strip()


def _level(item_no: str, sub: str) -> str:
    depth = item_no.count(".") + 1 if item_no else 1
    if sub:
        return "nested"
    return "main" if depth == 1 else ("sub" if depth == 2 else "nested")


def _code(item_no: str, sub: str) -> str:
    return f"{item_no.strip()}{sub.strip()}"


def _pdf_lines(path: str) -> tuple[list[list[str]], int]:
    from pypdf import PdfReader

    reader = PdfReader(path)
    pages = [[ln.rstrip() for ln in (p.extract_text() or "").splitlines() if ln.strip()] for p in reader.pages]
    return pages, len(reader.pages)


def _parse_lines(pages: list[list[str]], cfg: SorExtractRequest) -> list[dict[str, Any]]:
    # header/footer = lines repeated on >30% of pages
    freq = Counter(ln.strip().lower() for pg in pages for ln in set(pg))
    repeated = {k for k, v in freq.items() if len(pages) >= 3 and v >= max(2, 0.3 * len(pages))}
    rows: list[dict[str, Any]] = []
    chapter, last_main = "", ""
    cur: dict[str, Any] | None = None
    for pg in pages:
        for ln in pg:
            t = ln.strip()
            if not t or t.lower() in repeated or NOISE_RX.match(t):
                continue
            m_ch = CHAPTER_RX.match(t)
            if m_ch:
                chapter = f"{m_ch.group(2).upper()} - {m_ch.group(3).strip()}".strip(" -")
                cur = None
                continue
            m = CODE_RX.match(t)
            sub_m = SUB_RX.match(t) if not m and last_main else None
            if m and not re.match(r"^(" + UNITS + r"|mm|cm|%)\b", m.group(3), re.I):
                item_no, sub, text = m.group(1), (m.group(2) or ""), m.group(3)
                if not cfg.preserve_hierarchy:
                    sub = ""
                cur = {"chapter": chapter, "item_no": item_no, "sub_item": sub, "description": text, "unit": "", "rate_raw": ""}
                rows.append(cur)
                if not sub:
                    last_main = item_no
            elif sub_m and cfg.preserve_hierarchy:
                cur = {"chapter": chapter, "item_no": last_main, "sub_item": f"({sub_m.group(1).lower()})",
                       "description": sub_m.group(2), "unit": "", "rate_raw": ""}
                rows.append(cur)
            elif cur is not None and cfg.merge_multiline:
                cur["description"] = f"{cur['description']} {t}"
            else:
                continue
            tail = TAIL_RX.match(cur["description"]) if cur else None
            if tail and cur is not None:
                cur["description"], cur["unit"], cur["rate_raw"] = tail.group(1).strip(), tail.group(2).strip(), tail.group(3)
    return rows


def _sheet_rows(path: str, ext: str) -> tuple[list[dict[str, Any]], int]:
    import pandas as pd

    from routers.references import _template_rows

    df = pd.read_csv(path, header=None, dtype=str) if ext == ".csv" else pd.read_excel(path, header=None, dtype=str)
    df = df.fillna("")
    tpl = _template_rows(df) or []
    out = []
    for r in tpl:
        code = r.get("Item Code", "")
        m = re.match(r"^(.*?)(\((?:[ivxlcdm]+|[a-z]|\d{1,2})\))?$", code.strip(), re.I)
        out.append({"chapter": r.get("Chapter", ""), "item_no": m.group(1) if m else code, "sub_item": (m.group(2) or "") if m else "",
                    "description": r.get("Description", ""), "unit": r.get("Unit", ""), "rate_raw": r.get("Rate", ""),
                    "parent_code": r.get("Parent Code", "")})
    return out, len(df)


async def _validate_all(schedule: str | None = None) -> None:
    q: dict[str, Any] = {"removed": {"$ne": True}} if schedule is None else {"schedule": schedule, "removed": {"$ne": True}}
    rows = await db.sor_staging.find(q).to_list(20000)
    codes = Counter((r["schedule"], r["item_code"]) for r in rows)
    parents = {(r["schedule"], r.get("parent_code", "")) for r in rows if r.get("parent_code")}
    known = {(r["schedule"], r["item_code"]) for r in rows}
    for sched in {r["schedule"] for r in rows}:
        async for x in db.reference_items.find({"source": sched, "active": {"$ne": False}}, {"item_code": 1}):
            known.add((sched, x["item_code"]))
    for r in rows:
        msgs, status = [], "verified"
        has_children = (r["schedule"], r["item_code"]) in parents
        heading = has_children or r.get("hierarchy_level") == "chapter"
        if not r.get("item_code") or not str(r.get("description", "")).strip():
            msgs.append("Item number and description are required")
            status = "error"
        if codes[(r["schedule"], r["item_code"])] > 1:
            msgs.append("Duplicate item number in staging")
            status = "error"
        if await db.reference_items.find_one({"source": r["schedule"], "item_code": r["item_code"], "active": {"$ne": False}}):
            msgs.append("Already exists in the library — will be skipped")
            status = "error"
        if r.get("rate_leftover"):
            msgs.append(f"Rate not understood: '{r['rate_leftover']}'")
            status = "error"
        if status != "error" and not heading and (not r.get("unit") or not r.get("rate")):
            msgs.append("Payable item without unit or rate")
            status = "warning"
        if status != "error" and r.get("parent_code") and (r["schedule"], r["parent_code"]) not in known:
            msgs.append(f"Parent {r['parent_code']} not found")
            status = "warning"
        await db.sor_staging.update_one({"id": r["id"]}, {"$set": {"status": status, "messages": msgs, "is_heading": heading}})


def _derive(r: dict[str, Any], strict: bool = True) -> dict[str, Any]:
    """Recompute code / parent / level / numeric rate from the editable fields."""
    item_no, sub = str(r.get("item_no", "")).strip(), str(r.get("sub_item", "")).strip()
    r["item_code"] = _code(item_no, sub)
    if r.get("parent_code") is None:  # guess only on first extraction; an explicit "" (top level) is kept
        r["parent_code"] = item_no if sub else (item_no.rsplit(".", 1)[0] if "." in item_no else "")
    if r.get("hierarchy_level") not in LEVELS:
        r["hierarchy_level"] = _level(item_no, sub)
    r["rate"], r["rate_leftover"] = _rate(str(r.get("rate_raw", "")), strict)
    return r


@router.post("/sor-staging/analyze")
async def analyze(file: UploadFile, user: dict[str, Any] = Depends(require("reference:write"))):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in (".pdf", ".xlsx", ".xls", ".csv"):
        raise HTTPException(status_code=422, detail="Upload a PDF, Excel (.xlsx) or CSV SOR file")
    data = await file.read()
    if len(data) > 40 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="File larger than 40 MB")
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    fid = str(uuid.uuid4())
    path = os.path.join(UPLOAD_DIR, f"{fid}{ext}")
    with open(path, "wb") as fh:
        fh.write(data)
    pages = rows = 0
    text_ok = True
    try:
        if ext == ".pdf":
            pg, pages = _pdf_lines(path)
            text_ok = sum(len(p) for p in pg) > pages * 3
        else:
            _, rows = _sheet_rows(path, ext)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail=f"Could not read file: {exc}") from exc
    doc = {"id": fid, "file_name": file.filename, "path": path, "size_mb": round(len(data) / 1048576, 2),
           "format": ext.lstrip(".").upper(), "pages": pages, "rows": rows, "text_layer": text_ok,
           "uploaded_by": user["name"], "created_at": _now()}
    await db.sor_staging_files.insert_one(dict(doc))
    doc.pop("path")
    return clean(doc)


@router.post("/sor-staging/extract")
async def extract(body: SorExtractRequest, user: dict[str, Any] = Depends(require("reference:write"))):
    f = await db.sor_staging_files.find_one({"id": body.file_id})
    if not f or not os.path.exists(f["path"]):
        raise HTTPException(status_code=404, detail="Uploaded file not found — analyse it again")
    if body.sor_master_id:
        m = await db.sor_masters.find_one({"id": body.sor_master_id})
        if not m:
            raise HTTPException(status_code=404, detail="SOR master record not found")
        body.schedule, body.department = m["title"], body.department or m.get("category", "")
    if not body.schedule.strip():
        raise HTTPException(status_code=422, detail="Choose a SOR master record or enter the SOR name")
    ext = os.path.splitext(f["path"])[1].lower()
    if ext == ".pdf":
        pages, _ = _pdf_lines(f["path"])
        parsed = _parse_lines(pages, body)
    else:
        parsed, _ = _sheet_rows(f["path"], ext)
    batch = str(uuid.uuid4())
    docs = []
    derived = [_derive({**r, "parent_code": r.get("parent_code") or None}, body.strict_rate) for r in parsed]
    codes = {d["item_code"] for d in derived}
    lib = {x["item_code"] async for x in db.reference_items.find({"source": body.schedule.strip(), "active": {"$ne": False}}, {"item_code": 1})}
    parent_of: dict[str, str] = {}
    for d in derived:  # a guessed parent that exists nowhere (e.g. chapter number "4") → top level
        if d["parent_code"] and d["parent_code"] not in codes and d["parent_code"] not in lib:
            d["parent_code"] = ""
        parent_of[d["item_code"]] = d["parent_code"]
    for d in derived:
        depth, cur = 0, d["parent_code"]
        while cur and depth < 6:
            depth, cur = depth + 1, parent_of.get(cur, "")
        d["hierarchy_level"] = "main" if depth == 0 else ("sub" if depth == 1 else "nested")
    for i, d in enumerate(derived):
        docs.append({**d, "id": str(uuid.uuid4()), "seq": i + 1, "batch_id": batch, "file_name": f["file_name"],
                     "schedule": body.schedule.strip(), "department": body.department.strip(), "sor_master_id": body.sor_master_id, "status": "warning",
                     "messages": [], "created_by": user["name"], "created_at": _now()})
    if docs:
        await db.sor_staging.insert_many(docs)
    await _validate_all(body.schedule.strip())
    counts = Counter([r["status"] async for r in db.sor_staging.find({"batch_id": batch}, {"status": 1})])
    return {"extracted": len(docs), "counts": dict(counts), "text_layer": f.get("text_layer", True)}


@router.get("/sor-staging")
async def list_staging(status: str = "", user: dict[str, Any] = Depends(require("reference:read"))):
    q: dict[str, Any] = {"removed": {"$ne": True}}
    if status in ("verified", "warning", "error"):
        q["status"] = status
    rows = await db.sor_staging.find(q).sort([("created_at", 1), ("seq", 1)]).to_list(20000)
    total = Counter([r["status"] async for r in db.sor_staging.find({"removed": {"$ne": True}}, {"status": 1})])
    return {"rows": [clean(r) for r in rows], "counts": dict(total), "total": sum(total.values())}


@router.patch("/sor-staging/{row_id}")
async def patch_staging(row_id: str, body: SorStagingPatch, user: dict[str, Any] = Depends(require("reference:write"))):
    r = await db.sor_staging.find_one({"id": row_id, "removed": {"$ne": True}})
    if not r:
        raise HTTPException(status_code=404, detail="Staging row not found")
    upd = {k: (v.strip() if isinstance(v, str) else v) for k, v in body.model_dump().items() if v is not None}
    if "rate" in upd:
        upd["rate_raw"] = upd.pop("rate")
    if upd.get("hierarchy_level") and upd["hierarchy_level"] not in LEVELS:
        raise HTTPException(status_code=422, detail="Unknown hierarchy level")
    merged = _derive({**r, **upd})
    keep = {k: merged[k] for k in ("chapter", "item_no", "sub_item", "description", "unit", "rate_raw", "rate", "rate_leftover",
                                   "parent_code", "hierarchy_level", "item_code")}
    await db.sor_staging.update_one({"id": row_id}, {"$set": {**keep, "edited_by": user["name"], "edited_at": _now()}})
    await _validate_all(r["schedule"])
    return clean(await db.sor_staging.find_one({"id": row_id}))


@router.post("/sor-staging/revalidate")
async def revalidate(user: dict[str, Any] = Depends(require("reference:write"))):
    await _validate_all()
    return {"ok": True}


@router.post("/sor-staging/delete")
async def delete_rows(body: BulkIds, user: dict[str, Any] = Depends(require("reference:write"))):
    res = await db.sor_staging.update_many({"id": {"$in": body.ids}, "removed": {"$ne": True}},
                                           {"$set": {"removed": True, "removed_reason": "deleted", "removed_by": user["name"], "removed_at": _now()}})
    await _validate_all()
    return {"deleted": res.modified_count}


@router.post("/sor-staging/clear")
async def clear_all(user: dict[str, Any] = Depends(require("reference:write"))):
    res = await db.sor_staging.update_many({"removed": {"$ne": True}},
                                           {"$set": {"removed": True, "removed_reason": "cleared", "removed_by": user["name"], "removed_at": _now()}})
    return {"deleted": res.modified_count}


@router.get("/sor-staging/export.csv")
async def export_preview(user: dict[str, Any] = Depends(require("reference:read"))):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["S.No", "Schedule", "Chapter", "Item No.", "Sub-Item", "Item Code", "Parent Code", "Description", "Unit", "Rate", "Level", "Status", "Messages"])
    async for r in db.sor_staging.find({"removed": {"$ne": True}}).sort([("created_at", 1), ("seq", 1)]):
        w.writerow([r.get("seq"), r["schedule"], r.get("chapter", ""), r.get("item_no", ""), r.get("sub_item", ""), r["item_code"],
                    r.get("parent_code", ""), r.get("description", ""), r.get("unit", ""), r.get("rate", 0), r.get("hierarchy_level", ""),
                    r.get("status", ""), "; ".join(r.get("messages", []))])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="SOR_staging_preview.csv"'})


@router.post("/sor-staging/commit")
async def commit(body: SorCommitRequest, user: dict[str, Any] = Depends(require("reference:write"))):
    await _validate_all()
    q: dict[str, Any] = {"id": {"$in": body.ids}} if body.ids else {"status": "verified"}
    q["removed"] = {"$ne": True}
    rows = await db.sor_staging.find(q).sort([("seq", 1)]).to_list(20000)
    eff = body.effective_from or datetime.now().strftime("%Y-%m-%d")
    committed, skipped, done_ids = 0, [], []
    masters = {m["id"]: m async for m in db.sor_masters.find({"id": {"$in": list({r.get("sor_master_id", "") for r in rows})}})}
    for r in rows:
        mst = masters.get(r.get("sor_master_id", ""), {})
        if r["status"] == "error":
            skipped.append(f"{r['item_code']}: {'; '.join(r.get('messages', []))}")
            continue
        if await db.reference_items.find_one({"source": r["schedule"], "item_code": r["item_code"], "active": {"$ne": False}}):
            skipped.append(f"{r['item_code']}: already in library")
            continue
        await db.reference_items.insert_one({
            "id": str(uuid.uuid4()), "item_code": r["item_code"], "description": r["description"], "specification": "",
            "unit": r.get("unit", ""), "base_rate": r.get("rate", 0.0), "source": r["schedule"], "category": r.get("chapter", "") or "Imported",
            "department": r.get("department", ""), "chapter": r.get("chapter", ""), "authority": mst.get("authority") or r["schedule"],
            "effective_from": body.effective_from or mst.get("effective_date") or eff, "year": mst.get("year", ""),
            "sor_master_id": r.get("sor_master_id", ""), "state": mst.get("state", ""), "region": mst.get("region", ""),
            "version": (body.version if body.version not in ("", "1.0") else mst.get("revision")) or "1.0", "parent_code": r.get("parent_code", ""), "is_heading": bool(r.get("is_heading")),
            "hierarchy_level": r.get("hierarchy_level", ""), "sub_item": r.get("sub_item", ""), "validation_status": r["status"],
            "active": True, "source_file": r.get("file_name", ""),
            "rate_history": [{"rate": r.get("rate", 0.0), "effective_from": eff, "changed_by": user["name"], "changed_at": datetime.now().isoformat()}],
            "created_at": _now(),
        })
        committed += 1
        done_ids.append(r["id"])
    if done_ids:
        await db.sor_staging.update_many({"id": {"$in": done_ids}},  # committed rows leave the staging view
                                         {"$set": {"removed": True, "removed_reason": "committed", "removed_by": user["name"], "removed_at": _now()}})
    await db.reference_imports.insert_one({
        "id": str(uuid.uuid4()), "ts": _now(), "file_name": rows[0].get("file_name", "") if rows else "", "source": "Staging commit",
        "processed": len(rows), "imported": committed, "skipped": len(skipped), "warnings": len(skipped), "by": user["name"],
        "notes": "; ".join(skipped[:5]),
    })
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": _now(), "user_id": user["id"], "user_name": user["name"], "action": "import",
        "entity": "reference_items", "entity_id": "staging-commit", "summary": f"Committed {committed} SOR items from staging ({len(skipped)} skipped)",
    })
    await _validate_all()
    return {"committed": committed, "skipped": skipped[:50]}


SOR_CATEGORIES = {"Building", "Road", "Water Supply", "Sewerage", "Electrical", "Bridge", "Irrigation", "Mechanical", "Other"}


@router.get("/sor-masters")
async def list_masters(user: dict[str, Any] = Depends(require("reference:read"))):
    rows = await db.sor_masters.find({}).sort("created_at", -1).to_list(500)
    out = []
    for r in rows:
        r = clean(r)
        r["item_count"] = await db.reference_items.count_documents({"source": r["title"], "active": {"$ne": False}})
        out.append(r)
    return out


@router.post("/sor-masters")
async def create_master(body: SorMasterCreate, user: dict[str, Any] = Depends(require("reference:write"))):
    title = body.title.strip()
    if not title or not body.authority.strip() or not body.year.strip():
        raise HTTPException(status_code=422, detail="SOR Title, Issuing Authority and Year are required")
    if body.category not in SOR_CATEGORIES:
        raise HTTPException(status_code=422, detail="Choose a valid SOR category")
    if await db.sor_masters.find_one({"title": {"$regex": f"^{re.escape(title)}$", "$options": "i"}}):
        raise HTTPException(status_code=409, detail="A SOR master with this title already exists")
    seq = await db.sor_masters.count_documents({}) + 1
    doc = {**body.model_dump(), "title": title, "id": str(uuid.uuid4()), "record_no": f"SOR-{seq:04d}",
           "created_by": user["name"], "created_at": _now()}
    await db.sor_masters.insert_one(dict(doc))
    await db.audit_logs.insert_one({"id": str(uuid.uuid4()), "ts": _now(), "user_id": user["id"], "user_name": user["name"],
                                    "action": "create", "entity": "sor_master", "entity_id": doc["id"],
                                    "summary": f"Registered SOR master {doc['record_no']} — {title} ({body.authority}, {body.year})"})
    return clean(doc)
