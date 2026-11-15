"""Subcontractor workspace inside a project: agreement + scope + allocated BOQ quantities,
running bills validated against allocation, approval (segregation of duties), payment
through an accounting voucher, and progress / retention rollups."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.agg import boq_items
from lib.audit import audit, now
from lib.authz import ensure_not_self, require, visible_project
from lib.calc import D, line_amount, money, qty
from lib.dates import today_iso
from lib.db import db
from models.erp import SubBillCreate, SubcontractCreate, clean

router = APIRouter()

LIVE_BILL = {"submitted", "approved", "paid"}


async def _rollup(sc: dict[str, Any]) -> dict[str, Any]:
    clean(sc)
    bills = [clean(b) for b in await db.subcontract_bills.find({"subcontract_id": sc["id"]}).sort("created_at", 1).to_list(500)]
    live = [b for b in bills if b["status"] in LIVE_BILL]
    billed = {i: 0.0 for i in range(len(sc["items"]))}
    for b in live:
        for ln in b["lines"]:
            billed[ln["item_index"]] = qty(D(billed.get(ln["item_index"], 0)) + D(ln["qty"]))
    for i, it in enumerate(sc["items"]):
        it["billed_qty"] = billed.get(i, 0.0)
        it["balance_qty"] = qty(D(it["qty"]) - D(it["billed_qty"]))
    sc["bills"] = bills
    sc["billed_amount"] = money(sum(D(b["gross"]) for b in live))
    sc["paid_amount"] = money(sum(D(b["net"]) for b in bills if b["status"] == "paid"))
    sc["retention_held"] = money(sum(D(b["retention"]) for b in live))
    sc["progress_pct"] = round(float(D(sc["billed_amount"]) / D(sc["contract_value"]) * 100), 1) if sc["contract_value"] else 0.0
    return sc


@router.get("/projects/{project_id}/subcontracts")
async def list_subcontracts(project_id: str, user: dict[str, Any] = Depends(require("subcontract:read"))):
    await visible_project(project_id, user)
    rows = await db.subcontracts.find({"project_id": project_id}).sort("created_at", 1).to_list(200)
    return [await _rollup(r) for r in rows]


@router.post("/projects/{project_id}/subcontracts")
async def create_subcontract(project_id: str, body: SubcontractCreate, user: dict[str, Any] = Depends(require("subcontract:write"))):
    project = await visible_project(project_id, user)
    sub = await db.master_data.find_one({"id": body.subcontractor_id, "type": "subcontractor", "active": True})
    if not sub:
        raise HTTPException(status_code=422, detail="Choose an active subcontractor from Master Data")
    if not body.agreement_no.strip():
        raise HTTPException(status_code=422, detail="Agreement number is required")
    if await db.subcontracts.find_one({"agreement_no": body.agreement_no.strip()}):
        raise HTTPException(status_code=409, detail="This agreement number is already used")
    if not body.items:
        raise HTTPException(status_code=422, detail="Allocate at least one BOQ item")
    if not (0 <= body.retention_pct <= 20 and 0 <= body.tds_pct <= 10):
        raise HTTPException(status_code=422, detail="Retention must be 0–20% and TDS 0–10%")
    if body.start_date and body.end_date and body.end_date < body.start_date:
        raise HTTPException(status_code=422, detail="End date cannot be before start date")
    boq = {b["id"]: b for b in await boq_items(project_id)}
    allocated: dict[str, float] = {}
    async for other in db.subcontracts.find({"project_id": project_id, "status": {"$ne": "terminated"}}):
        for it in other["items"]:
            allocated[it["boq_item_id"]] = float(D(allocated.get(it["boq_item_id"], 0)) + D(it["qty"]))
    items = []
    for it in body.items:
        b = boq.get(it.boq_item_id)
        if not b:
            raise HTTPException(status_code=422, detail="BOQ item does not belong to this project")
        if it.qty <= 0 or it.rate <= 0:
            raise HTTPException(status_code=422, detail="Quantity and rate must be positive")
        free = qty(D(b.get("qty", 0)) - D(allocated.get(it.boq_item_id, 0)))
        if it.qty > free:
            raise HTTPException(status_code=422, detail=f"Item {b.get('serial_no')}: only {free} {b.get('unit', '')} left to allocate")
        allocated[it.boq_item_id] = float(D(allocated.get(it.boq_item_id, 0)) + D(it.qty))
        items.append({"boq_item_id": b["id"], "serial_no": b.get("serial_no"), "description": b.get("description", ""),
                      "unit": b.get("unit", ""), "qty": qty(it.qty), "rate": money(it.rate), "amount": line_amount(it.qty, it.rate)})
    doc = {
        **body.model_dump(exclude={"items"}), "id": str(uuid.uuid4()), "project_id": project_id,
        "agreement_no": body.agreement_no.strip(), "subcontractor_name": sub["name"], "trade": sub.get("category", ""),
        "items": items, "contract_value": money(sum(D(i["amount"]) for i in items)), "status": "active",
        "created_by": user["id"], "created_by_name": user["name"], "created_at": now(),
    }
    await db.subcontracts.insert_one(dict(doc))
    await audit(user, "create", "subcontract", doc["id"], project_id,
                f"Subcontract {doc['agreement_no']} with {sub['name']} — ₹{doc['contract_value']:,.2f} in {project['code']}")
    return await _rollup(doc)


@router.post("/subcontracts/{sc_id}/status")
async def set_status(sc_id: str, status: str, user: dict[str, Any] = Depends(require("subcontract:approve"))):
    sc = await db.subcontracts.find_one({"id": sc_id})
    if not sc:
        raise HTTPException(status_code=404, detail="Subcontract not found")
    await visible_project(sc["project_id"], user)
    if status not in ("active", "completed", "terminated"):
        raise HTTPException(status_code=422, detail="Unknown status")
    await db.subcontracts.update_one({"id": sc_id}, {"$set": {"status": status}})
    await audit(user, "update", "subcontract", sc_id, sc["project_id"], f"Subcontract {sc['agreement_no']} marked {status}")
    return await _rollup(await db.subcontracts.find_one({"id": sc_id}))


@router.post("/subcontracts/{sc_id}/bills")
async def create_bill(sc_id: str, body: SubBillCreate, user: dict[str, Any] = Depends(require("subcontract:write"))):
    sc = await db.subcontracts.find_one({"id": sc_id})
    if not sc:
        raise HTTPException(status_code=404, detail="Subcontract not found")
    await visible_project(sc["project_id"], user)
    if sc["status"] != "active":
        raise HTTPException(status_code=422, detail="Bills can only be raised on an active subcontract")
    rolled = await _rollup(dict(sc))
    lines = []
    for ln in body.lines:
        if ln.qty <= 0:
            continue
        if not 0 <= ln.item_index < len(rolled["items"]):
            raise HTTPException(status_code=422, detail="Unknown subcontract item")
        it = rolled["items"][ln.item_index]
        if ln.qty > it["balance_qty"]:
            raise HTTPException(status_code=422, detail=f"Item {it['serial_no']}: only {it['balance_qty']} {it['unit']} left to bill")
        lines.append({"item_index": ln.item_index, "description": it["description"], "unit": it["unit"],
                      "qty": qty(ln.qty), "rate": it["rate"], "amount": line_amount(ln.qty, it["rate"])})
    if not lines:
        raise HTTPException(status_code=422, detail="Enter quantity for at least one item")
    gross = money(sum(D(x["amount"]) for x in lines))
    retention = money(D(gross) * D(sc["retention_pct"]) / 100)
    tds = money(D(gross) * D(sc["tds_pct"]) / 100)
    seq = await db.subcontract_bills.count_documents({"subcontract_id": sc_id}) + 1
    doc = {"id": str(uuid.uuid4()), "subcontract_id": sc_id, "project_id": sc["project_id"],
           "bill_no": f"{sc['agreement_no']}/RA-{seq:02d}", "bill_date": body.bill_date or today_iso(),
           "remarks": body.remarks[:400], "lines": lines, "gross": gross, "retention": retention, "tds": tds,
           "net": money(D(gross) - D(retention) - D(tds)), "status": "submitted",
           "created_by": user["id"], "created_by_name": user["name"], "created_at": now(),
           "approved_by": "", "approved_by_name": "", "voucher_no": ""}
    await db.subcontract_bills.insert_one(dict(doc))
    await audit(user, "create", "subcontract_bill", doc["id"], sc["project_id"], f"Subcontract bill {doc['bill_no']} — gross ₹{gross:,.2f}")
    return clean(doc)


async def _bill(bill_id: str, user: dict[str, Any]) -> dict[str, Any]:
    b = await db.subcontract_bills.find_one({"id": bill_id})
    if not b:
        raise HTTPException(status_code=404, detail="Bill not found")
    await visible_project(b["project_id"], user)
    return b


@router.post("/subcontract-bills/{bill_id}/approve")
async def approve_bill(bill_id: str, user: dict[str, Any] = Depends(require("subcontract:approve"))):
    b = await _bill(bill_id, user)
    if b["status"] != "submitted":
        raise HTTPException(status_code=422, detail="Only submitted bills can be approved")
    ensure_not_self(user, b, "created_by")
    await db.subcontract_bills.update_one({"id": bill_id}, {"$set": {"status": "approved", "approved_by": user["id"], "approved_by_name": user["name"], "approved_at": now()}})
    await audit(user, "approve", "subcontract_bill", bill_id, b["project_id"], f"Approved subcontract bill {b['bill_no']}")
    return {"ok": True}


@router.post("/subcontract-bills/{bill_id}/reject")
async def reject_bill(bill_id: str, user: dict[str, Any] = Depends(require("subcontract:approve"))):
    b = await _bill(bill_id, user)
    if b["status"] != "submitted":
        raise HTTPException(status_code=422, detail="Only submitted bills can be rejected")
    await db.subcontract_bills.update_one({"id": bill_id}, {"$set": {"status": "rejected"}})
    await audit(user, "reject", "subcontract_bill", bill_id, b["project_id"], f"Rejected subcontract bill {b['bill_no']}")
    return {"ok": True}


@router.post("/subcontract-bills/{bill_id}/pay")
async def pay_bill(bill_id: str, user: dict[str, Any] = Depends(require("accounting:write"))):
    from routers.accounting import create_voucher_doc

    b = await _bill(bill_id, user)
    if b["status"] != "approved":
        raise HTTPException(status_code=422, detail="Only approved bills can be paid")
    sc = await db.subcontracts.find_one({"id": b["subcontract_id"]})
    v = await create_voucher_doc({"voucher_type": "payment", "project_id": b["project_id"], "party": sc["subcontractor_name"],
                                  "party_type": "subcontractor", "head": "subcontract", "amount": b["net"],
                                  "narration": f"Subcontract bill {b['bill_no']} (gross {b['gross']}, retention {b['retention']}, TDS {b['tds']})",
                                  "bill_ref": b["bill_no"]}, user)
    await db.subcontract_bills.update_one({"id": bill_id}, {"$set": {"status": "paid", "voucher_no": v["voucher_no"], "paid_at": now()}})
    return {"ok": True, "voucher_no": v["voucher_no"]}
