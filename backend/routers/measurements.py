"""Digital Measurement Book (CPWD Form 23 style): measurement sheets per BOQ item with
L×B×D×N entries, previous/current/cumulative quantities, and a JE→AE→EE approval chain.
Approved measurements lock the quantities that contractor billing certifies against."""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.agg import approved_cum_by_boq, boq_items
from lib.authz import ensure_not_self, require, visible_project
from lib.calc import D, entry_qty, qty, sheet_total
from lib.db import db
from models.erp import MBEntry, SheetCreate, SheetEntryPatch, clean

router = APIRouter()


async def _sheet_or_404(sheet_id: str) -> dict[str, Any]:
    sheet = await db.measurement_sheets.find_one({"id": sheet_id})
    if not sheet:
        raise HTTPException(status_code=404, detail="Measurement sheet not found")
    return sheet


async def _scoped_sheet(sheet_id: str, user: dict[str, Any]) -> dict[str, Any]:
    sheet = await _sheet_or_404(sheet_id)
    await visible_project(sheet["project_id"], user)
    return sheet


def _finalize_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for n, e in enumerate(entries, 1):
        e["no"] = n
        if any(D(e.get(k)) > 0 for k in ("length", "breadth", "depth")):
            e["qty"] = entry_qty(e.get("length"), e.get("breadth"), e.get("depth"), e.get("nos", 1))
        else:
            e["qty"] = qty(e.get("qty"))
    return entries


async def _recompute(sheet: dict[str, Any]) -> dict[str, Any]:
    boq = await db.boq_items.find_one({"id": sheet["boq_item_id"]})
    approved = await approved_cum_by_boq(sheet["project_id"])
    previous = D(approved.get(sheet["boq_item_id"], 0))
    # if this sheet is already counted as executed in the DB, exclude its own contribution
    stored = await db.measurement_sheets.find_one({"id": sheet["id"]}, {"current_qty": 1, "status": 1})
    if stored and stored.get("status") in ("verified", "approved"):
        previous -= D(stored.get("current_qty"))
    current = D(sheet_total(sheet.get("entries", [])))
    cumulative = previous + current
    sheet["previous_qty"] = qty(previous)
    sheet["current_qty"] = qty(current)
    sheet["cumulative_qty"] = qty(cumulative)
    sheet["balance_qty"] = qty(D((boq or {}).get("qty", 0)) - cumulative) if boq else 0
    return sheet


async def _audit(user: dict[str, Any], action: str, sheet: dict[str, Any], summary: str) -> None:
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": action, "entity": "mb_sheet", "entity_id": sheet["id"],
        "project_id": sheet["project_id"], "summary": summary,
    })


@router.get("/mb/sheets")
async def list_sheets(project_id: str = "", boq_item_id: str = "",
                      user: dict[str, Any] = Depends(require("mb:read"))):
    query: dict[str, Any] = {}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    if boq_item_id:
        query["boq_item_id"] = boq_item_id
    rows = await db.measurement_sheets.find(query).sort("created_at", -1).to_list(500)
    return [clean(r) for r in rows]


@router.get("/mb/sheets/{sheet_id}")
async def get_sheet(sheet_id: str, user: dict[str, Any] = Depends(require("mb:read"))):
    sheet = await _scoped_sheet(sheet_id, user)
    boq = await db.boq_items.find_one({"id": sheet["boq_item_id"]})
    return {"sheet": clean(sheet), "boq_item": clean(boq)}


@router.get("/mb/context/{project_id}/{boq_item_id}")
async def sheet_context(project_id: str, boq_item_id: str,
                        user: dict[str, Any] = Depends(require("mb:read"))):
    await visible_project(project_id, user)
    boq = await db.boq_items.find_one({"id": boq_item_id})
    if not boq:
        raise HTTPException(status_code=404, detail="BOQ item not found")
    approved = await approved_cum_by_boq(project_id)
    executed = approved.get(boq_item_id, 0)
    return {
        "boq_item": clean(boq),
        "executed_qty": executed,
        "balance_qty": qty(D(boq.get("qty", 0)) - D(executed)),
    }


@router.post("/mb/sheets")
async def create_sheet(body: SheetCreate, user: dict[str, Any] = Depends(require("mb:write"))):
    await visible_project(body.project_id, user)
    boq = await db.boq_items.find_one({"id": body.boq_item_id, "project_id": body.project_id, "active": True})
    if not boq:
        raise HTTPException(status_code=404, detail="BOQ item not found — approve an estimate first")
    if not body.entries:
        raise HTTPException(status_code=422, detail="Add at least one measurement entry")
    count = await db.measurement_sheets.count_documents({"project_id": body.project_id})
    entries = _finalize_entries([e.model_dump() for e in body.entries])
    doc = {
        "id": str(uuid.uuid4()), "project_id": body.project_id, "boq_item_id": body.boq_item_id,
        "sheet_no": f"MB-{count + 1:03d}", "mb_book_no": body.mb_book_no or "MB-1",
        "date": body.date or datetime.now().strftime("%Y-%m-%d"),
        "entries": entries, "status": "draft", "remarks": body.remarks,
        "created_by": user["id"], "created_at": datetime.now().replace(tzinfo=None), "history": [],
        "submitted_by": "", "submitted_by_name": "", "verified_by": "", "verified_by_name": "",
        "approved_by": "", "approved_by_name": "", "approved_at": None, "rejection_note": "",
        "previous_qty": 0, "current_qty": 0, "cumulative_qty": 0, "balance_qty": 0,
    }
    await _recompute(doc)
    await db.measurement_sheets.insert_one(dict(doc))
    await _audit(user, "create", doc, f"Created measurement sheet {doc['sheet_no']} for {boq['description'][:50]} (qty {doc['current_qty']})")
    return clean(doc)


@router.patch("/mb/sheets/{sheet_id}/entries")
async def patch_entries(sheet_id: str, body: SheetEntryPatch,
                        user: dict[str, Any] = Depends(require("mb:write"))):
    sheet = await _scoped_sheet(sheet_id, user)
    if sheet["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Approved measurements are locked — record a new sheet for corrections")
    sheet["entries"] = _finalize_entries([e.model_dump() for e in body.entries])
    if body.remarks is not None:
        sheet["remarks"] = body.remarks
    if body.date:
        sheet["date"] = body.date
    await _recompute(sheet)
    await db.measurement_sheets.replace_one({"id": sheet_id}, sheet)
    await _audit(user, "update", sheet, f"Edited measurements on {sheet['sheet_no']}")
    return clean(sheet)


@router.post("/mb/sheets/{sheet_id}/submit")
async def submit_sheet(sheet_id: str, user: dict[str, Any] = Depends(require("mb:submit"))):
    sheet = await _scoped_sheet(sheet_id, user)
    if sheet["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Only a draft sheet can be submitted")
    if not sheet.get("entries"):
        raise HTTPException(status_code=422, detail="Cannot submit an empty measurement sheet")
    sheet["status"] = "submitted"
    sheet["submitted_by"] = user["id"]
    sheet["submitted_by_name"] = user["name"]
    sheet["rejection_note"] = ""
    sheet["history"] = sheet.get("history", []) + [{"action": "submitted", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    await _recompute(sheet)
    await db.measurement_sheets.replace_one({"id": sheet_id}, sheet)
    await _audit(user, "submit", sheet, f"Submitted {sheet['sheet_no']} (current qty {sheet['current_qty']})")
    return clean(sheet)


@router.post("/mb/sheets/{sheet_id}/verify")
async def verify_sheet(sheet_id: str, user: dict[str, Any] = Depends(require("mb:verify"))):
    sheet = await _scoped_sheet(sheet_id, user)
    if sheet["status"] != "submitted":
        raise HTTPException(status_code=409, detail="Sheet must be submitted for verification")
    ensure_not_self(user, sheet, "submitted_by")
    sheet["status"] = "verified"
    sheet["verified_by"] = user["id"]
    sheet["verified_by_name"] = user["name"]
    sheet["history"] = sheet.get("history", []) + [{"action": "verified", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    await db.measurement_sheets.replace_one({"id": sheet_id}, sheet)
    await _audit(user, "verify", sheet, f"Verified {sheet['sheet_no']}")
    return clean(sheet)


@router.post("/mb/sheets/{sheet_id}/approve")
async def approve_sheet(sheet_id: str, user: dict[str, Any] = Depends(require("mb:approve"))):
    sheet = await _scoped_sheet(sheet_id, user)
    if sheet["status"] not in ("submitted", "verified"):
        raise HTTPException(status_code=409, detail="Sheet must be verified before approval")
    ensure_not_self(user, sheet, "submitted_by")
    sheet["status"] = "approved"
    sheet["approved_by"] = user["id"]
    sheet["approved_by_name"] = user["name"]
    sheet["approved_at"] = datetime.now().replace(tzinfo=None)
    sheet["history"] = sheet.get("history", []) + [{"action": "approved", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    await _recompute(sheet)
    await db.measurement_sheets.replace_one({"id": sheet_id}, sheet)
    await _audit(user, "approve", sheet, f"Approved {sheet['sheet_no']} — executed qty now {sheet['cumulative_qty']}")
    return clean(sheet)


@router.post("/mb/sheets/{sheet_id}/reject")
async def reject_sheet(sheet_id: str, note: str = "Measurements require correction",
                       user: dict[str, Any] = Depends(require("mb:verify"))):
    sheet = await _scoped_sheet(sheet_id, user)
    if sheet["status"] not in ("submitted", "verified"):
        raise HTTPException(status_code=409, detail="Only a submitted sheet can be returned")
    ensure_not_self(user, sheet, "submitted_by")
    sheet["status"] = "rejected"
    sheet["rejection_note"] = note[:300]
    sheet["history"] = sheet.get("history", []) + [{"action": "rejected", "by": user["name"], "at": datetime.now().isoformat(), "note": note[:200]}]
    await db.measurement_sheets.replace_one({"id": sheet_id}, sheet)
    await _audit(user, "reject", sheet, f"Returned {sheet['sheet_no']}: {note[:120]}")
    return clean(sheet)
