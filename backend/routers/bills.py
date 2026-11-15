"""Contractor and client billing engines.

Quantities only ever come from APPROVED measurement sheets; a bill line's current quantity
is capped at (approved cumulative − already certified cumulative), so previously certified
work can never be double-billed. Statutory deductions come from the tax_config collection.
"""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.agg import (
    approved_cum_by_boq,
    boq_items,
    certified_cum_by_boq,
    tax_rates,
)
from lib.authz import ensure_not_self, require, visible_project
from lib.calc import D, money, net_payable, qty, statutory_deductions, sum_amounts
from lib.db import db
from models.erp import BillLine, DeductionOther, clean

router = APIRouter()

CONTRACTOR_CERTIFIED = {"approved", "certified", "paid"}
CLIENT_CERTIFIED = {"approved", "paid"}


async def _bill_or_404(bill_id: str) -> dict[str, Any]:
    bill = await db.contractor_bills.find_one({"id": bill_id})
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")
    return bill


async def _audit(user: dict[str, Any], action: str, bill: dict[str, Any], summary: str) -> None:
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": action, "entity": "contractor_bill", "entity_id": bill["id"],
        "project_id": bill["project_id"], "summary": summary,
    })


def _hist(bill: dict[str, Any], action: str, user: dict[str, Any], note: str = "") -> list[dict[str, Any]]:
    return bill.get("history", []) + [{"action": action, "by": user["name"], "at": datetime.now().isoformat(), "note": note[:200]}]


async def _prefill_lines(project_id: str, include_all: bool = False) -> list[dict[str, Any]]:
    boq = [b for b in await boq_items(project_id) if b.get("active", True)]
    approved = await approved_cum_by_boq(project_id)
    certified = await certified_cum_by_boq(project_id)
    lines: list[dict[str, Any]] = []
    for n, b in enumerate(boq, 1):
        prev = certified.get(b["id"], 0)
        approved_qty = approved.get(b["id"], 0)
        ceiling = qty(D(approved_qty) - D(prev))
        if ceiling <= 0 and not include_all:
            continue
        curr = ceiling
        lines.append({
            "id": str(uuid.uuid4()), "boq_item_id": b["id"], "serial_no": n,
            "item_code": b.get("item_code", ""), "description": b["description"], "unit": b["unit"],
            "prev_qty": prev, "curr_qty": curr, "cum_qty": qty(D(prev) + D(curr)),
            "approved_qty": approved_qty, "rate": b.get("rate", 0),
            "amount": money(D(curr) * D(b.get("rate"))), "source": "variation" if b.get("is_variation") else "boq",
        })
    return lines


def _compute_bill(doc: dict[str, Any], rates: dict[str, float]) -> dict[str, Any]:
    lines = doc.get("lines", [])
    for line in lines:
        line["amount"] = money(D(line.get("curr_qty")) * D(line.get("rate")))
    gross = sum_amounts(lines)
    ded = statutory_deductions(gross, rates)
    ded["advance_recovery"] = money(doc.get("deductions", {}).get("advance_recovery", 0))
    others_raw = doc.get("deductions", {}).get("others", [])
    ded["others"] = [{"label": o.get("label", ""), "amount": money(o.get("amount", 0))} for o in others_raw]
    ded["retention_pct"] = rates.get("retention", 0)
    ded["tds_it_pct"] = rates.get("tds_it", 0)
    ded["gst_tds_pct"] = rates.get("gst_tds", 0)
    ded["labour_cess_pct"] = rates.get("labour_cess", 0)
    ded["total"] = money(D(ded["retention"]) + D(ded["tds_it"]) + D(ded["gst_tds"]) + D(ded["labour_cess"])
                         + D(ded["advance_recovery"]) + sum(D(o["amount"]) for o in ded["others"]))
    doc["gross"] = gross
    doc["deductions"] = ded
    doc["net_payable"] = net_payable(gross, ded, ded["advance_recovery"], ded["others"])
    return doc


async def _validate_line_ceilings(project_id: str, lines: list[dict[str, Any]], exclude_bill: str | None = None) -> None:
    approved = await approved_cum_by_boq(project_id)
    certified = await certified_cum_by_boq(project_id, exclude_bill_id=exclude_bill)
    for line in lines:
        bid = line.get("boq_item_id", "")
        ceiling = qty(D(approved.get(bid, 0)) - D(certified.get(bid, 0)))
        if D(line.get("curr_qty")) > ceiling + 0.0001:
            boq = await db.boq_items.find_one({"id": bid}) or {}
            raise HTTPException(
                status_code=422,
                detail=f"Quantity {line.get('curr_qty')} for '{(boq.get('description') or bid)[:48]}' exceeds the billable ceiling {ceiling} (approved measurements minus already certified)",
            )


# ---------------------------------------------------------------- contractor bills

@router.get("/bills/contractor")
async def list_contractor_bills(project_id: str = "", user: dict[str, Any] = Depends(require("bill_contractor:read"))):
    query: dict[str, Any] = {}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    else:
        from lib.authz import project_scope_query

        scope = project_scope_query(user)
        if scope:
            ids = await db.projects.find(scope, {"id": 1}).to_list(2000)
            query["project_id"] = {"$in": [r["id"] for r in ids]}
    rows = await db.contractor_bills.find(query).sort("created_at", -1).to_list(300)
    return [clean(r) for r in rows]


@router.get("/bills/contractor/{bill_id}")
async def get_contractor_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_contractor:read"))):
    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    return clean(bill)


@router.get("/bills/contractor/next/{project_id}")
async def next_contractor_bill(project_id: str, user: dict[str, Any] = Depends(require("bill_contractor:write"))):
    project = await visible_project(project_id, user)
    count = await db.contractor_bills.count_documents({"project_id": project_id})
    lines = await _prefill_lines(project_id)
    certified_bills = await db.contractor_bills.find({"project_id": project_id, "status": {"$in": list(CONTRACTOR_CERTIFIED)}}).to_list(100)
    prev_amount = money(sum(D(b.get("gross")) for b in certified_bills))
    return {
        "bill_no": f"CB-{project['code']}-{count + 1:02d}",
        "ra_number": count + 1,
        "lines": lines,
        "prev_certified_amount": prev_amount,
        "tax_rates": await tax_rates(),
    }


@router.post("/bills/contractor")
async def create_contractor_bill(body: dict[str, Any], user: dict[str, Any] = Depends(require("bill_contractor:write"))):
    project = await visible_project(str(body.get("project_id", "")), user)
    raw_lines = body.get("lines", [])
    if not raw_lines:
        raise HTTPException(status_code=422, detail="A bill needs at least one line — approve measurements first")
    await _validate_line_ceilings(project["id"], raw_lines)
    count = await db.contractor_bills.count_documents({"project_id": project["id"]})
    doc = {
        "id": str(uuid.uuid4()), "project_id": project["id"],
        "bill_no": f"CB-{project['code']}-{count + 1:02d}",
        "bill_type": body.get("bill_type", "RA"), "ra_number": count + 1,
        "period_from": body.get("period_from", ""), "period_to": body.get("period_to", ""),
        "lines": raw_lines, "gross": 0,
        "deductions": {"advance_recovery": D(body.get("advance_recovery", 0)) if isinstance(body.get("advance_recovery"), (int, float)) else 0,
                        "others": body.get("others", [])},
        "net_payable": 0, "prev_certified_amount": 0, "status": "draft",
        "notes": str(body.get("notes", ""))[:500],
        "created_by": user["id"], "created_at": datetime.now().replace(tzinfo=None),
        "history": [], "submitted_by": "", "submitted_by_name": "", "checked_by": "", "checked_by_name": "",
        "approved_by": "", "approved_by_name": "", "certified_by": "", "certified_by_name": "",
        "certified_at": None, "paid_amount": 0, "payment_refs": [], "rejection_note": "",
    }
    doc = _compute_bill(doc, await tax_rates())
    doc["history"] = _hist(doc, "created", user)
    await db.contractor_bills.insert_one(dict(doc))
    await _audit(user, "create", doc, f"Created contractor {doc['bill_type']} bill {doc['bill_no']} — gross ₹{doc['gross']:,.2f}, net ₹{doc['net_payable']:,.2f}")
    return clean(doc)


@router.patch("/bills/contractor/{bill_id}")
async def patch_contractor_bill(bill_id: str, body: dict[str, Any],
                                user: dict[str, Any] = Depends(require("bill_contractor:write"))):
    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] != "draft":
        raise HTTPException(status_code=409, detail="Only a draft bill can be edited")
    if "lines" in body:
        await _validate_line_ceilings(bill["project_id"], body["lines"], exclude_bill=bill_id)
        bill["lines"] = body["lines"]
    if "advance_recovery" in body:
        bill.setdefault("deductions", {})["advance_recovery"] = body["advance_recovery"]
    if "others" in body:
        bill.setdefault("deductions", {})["others"] = body["others"]
    if "period_from" in body:
        bill["period_from"] = body["period_from"]
    if "period_to" in body:
        bill["period_to"] = body["period_to"]
    if "notes" in body:
        bill["notes"] = str(body["notes"])[:500]
    bill = _compute_bill(bill, await tax_rates())
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "update", bill, f"Edited draft bill {bill['bill_no']}")
    return clean(bill)


async def _transition_removed() -> None:  # replaced by explicit transitions below
    return None


@router.post("/bills/contractor/{bill_id}/check")
async def check_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_contractor:verify"))):
    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] != "submitted":
        raise HTTPException(status_code=409, detail="Only a submitted bill can be checked")
    ensure_not_self(user, bill, "submitted_by")
    bill["status"] = "checked"
    bill["checked_by"] = user["id"]
    bill["checked_by_name"] = user["name"]
    bill["history"] = _hist(bill, "checked", user)
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "check", bill, f"Checked {bill['bill_no']} — quantities and rates verified")
    return clean(bill)


@router.post("/bills/contractor/{bill_id}/approve")
async def approve_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_contractor:approve"))):
    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] not in ("submitted", "checked"):
        raise HTTPException(status_code=409, detail="Bill must be checked before approval")
    ensure_not_self(user, bill, "submitted_by")
    bill["status"] = "approved"
    bill["approved_by"] = user["id"]
    bill["approved_by_name"] = user["name"]
    bill["history"] = _hist(bill, "approved", user)
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "approve", bill, f"Approved {bill['bill_no']} — net payable ₹{bill['net_payable']:,.2f}")
    return clean(bill)


@router.post("/bills/contractor/{bill_id}/submit")
async def submit_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_contractor:write"))):
    bill = await _bill_or_404(bill_id)
    if bill["status"] != "draft":
        raise HTTPException(status_code=409, detail="Only a draft bill can be submitted")
    bill["status"] = "submitted"
    bill["submitted_by"] = user["id"]
    bill["submitted_by_name"] = user["name"]
    bill["rejection_note"] = ""
    bill["history"] = _hist(bill, "submitted", user)
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "submit", bill, f"Submitted {bill['bill_no']} for check (gross ₹{bill['gross']:,.2f})")
    return clean(bill)


@router.post("/bills/contractor/{bill_id}/certify")
async def certify_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_contractor:certify"))):
    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] != "approved":
        raise HTTPException(status_code=409, detail="Bill must be approved before certification")
    ensure_not_self(user, bill, "submitted_by")
    bill["status"] = "certified"
    bill["certified_by"] = user["id"]
    bill["certified_by_name"] = user["name"]
    bill["certified_at"] = datetime.now().replace(tzinfo=None)
    bill["history"] = _hist(bill, "certified", user)
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "certify", bill, f"Certified {bill['bill_no']} for payment — net ₹{bill['net_payable']:,.2f}")
    return clean(bill)


@router.post("/bills/contractor/{bill_id}/reject")
async def reject_bill(bill_id: str, note: str = "Returned for correction",
                      user: dict[str, Any] = Depends(require("bill_contractor:verify"))):
    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] not in ("submitted", "checked", "approved"):
        raise HTTPException(status_code=409, detail="Only a pending bill can be returned")
    bill["status"] = "draft"
    bill["rejection_note"] = note[:300]
    bill["history"] = _hist(bill, "rejected", user, note)
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "reject", bill, f"Returned {bill['bill_no']}: {note[:120]}")
    return clean(bill)


@router.post("/bills/contractor/{bill_id}/payment")
async def record_payment(bill_id: str, body: dict[str, Any],
                         user: dict[str, Any] = Depends(require("accounting:write"))):
    from routers.accounting import create_voucher_doc

    bill = await _bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] not in ("certified", "paid"):
        raise HTTPException(status_code=409, detail="Payment can only be recorded against a certified bill")
    amount = money(body.get("amount", 0))
    if amount <= 0:
        raise HTTPException(status_code=422, detail="Payment amount must be positive")
    remaining = money(D(bill["net_payable"]) - D(bill.get("paid_amount")))
    if amount > remaining + 0.005:
        raise HTTPException(status_code=422, detail=f"Amount exceeds the outstanding ₹{remaining:,.2f}")
    project = await db.projects.find_one({"id": bill["project_id"]})
    voucher = await create_voucher_doc({
        "voucher_type": "payment", "project_id": bill["project_id"], "party": project.get("contractor", "Contractor"),
        "party_type": "contractor", "head": "liability", "amount": amount,
        "mode": body.get("mode", "bank"), "date": body.get("date", ""), "narration": f"Payment against {bill['bill_no']}. {body.get('narration', '')}"[:300],
        "bill_ref": bill["id"],
    }, user)
    paid = money(D(bill.get("paid_amount")) + D(amount))
    bill["paid_amount"] = paid
    bill["payment_refs"] = bill.get("payment_refs", []) + [voucher["id"]]
    if paid >= float(bill["net_payable"]) - 0.005:
        bill["status"] = "paid"
    bill["history"] = _hist(bill, "payment", user, f"₹{amount:,.2f} via {voucher['voucher_no']}")
    await db.contractor_bills.replace_one({"id": bill_id}, bill)
    await _audit(user, "payment", bill, f"Recorded payment of ₹{amount:,.2f} against {bill['bill_no']} ({voucher['voucher_no']})")
    return clean(bill)


# ---------------------------------------------------------------- client bills

async def _client_bill_or_404(bill_id: str) -> dict[str, Any]:
    bill = await db.client_bills.find_one({"id": bill_id})
    if not bill:
        raise HTTPException(status_code=404, detail="Client bill not found")
    return bill


@router.get("/bills/client")
async def list_client_bills(project_id: str = "", user: dict[str, Any] = Depends(require("bill_client:read"))):
    query: dict[str, Any] = {}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    else:
        from lib.authz import project_scope_query

        scope = project_scope_query(user)
        if scope:
            ids = await db.projects.find(scope, {"id": 1}).to_list(2000)
            query["project_id"] = {"$in": [r["id"] for r in ids]}
    rows = await db.client_bills.find(query).sort("created_at", -1).to_list(300)
    return [clean(r) for r in rows]


@router.get("/bills/client/{bill_id}")
async def get_client_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_client:read"))):
    bill = await _client_bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    return clean(bill)


@router.get("/bills/client/next/{project_id}")
async def next_client_bill(project_id: str, user: dict[str, Any] = Depends(require("bill_client:write"))):
    project = await visible_project(project_id, user)
    count = await db.client_bills.count_documents({"project_id": project_id})
    lines = await _prefill_lines(project_id)
    certified = await db.client_bills.find({"project_id": project_id, "status": {"$in": list(CLIENT_CERTIFIED)}}).to_list(100)
    prev_amount = money(sum(D(b.get("gross")) + D(b.get("escalation")) for b in certified))
    return {
        "bill_no": f"CL-{project['code']}-{count + 1:02d}",
        "lines": lines,
        "prev_certified_amount": prev_amount,
    }


@router.post("/bills/client")
async def create_client_bill(body: dict[str, Any], user: dict[str, Any] = Depends(require("bill_client:write"))):
    project = await visible_project(str(body.get("project_id", "")), user)
    raw_lines = body.get("lines", [])
    if not raw_lines:
        raise HTTPException(status_code=422, detail="A client bill needs at least one line — approve measurements first")
    await _validate_line_ceilings(project["id"], raw_lines)
    count = await db.client_bills.count_documents({"project_id": project["id"]})
    gross = money(sum(D(l.get("curr_qty")) * D(l.get("rate")) for l in raw_lines))
    escalation = money(body.get("escalation", 0))
    doc = {
        "id": str(uuid.uuid4()), "project_id": project["id"],
        "bill_no": f"CL-{project['code']}-{count + 1:02d}",
        "bill_type": body.get("bill_type", "RA"),
        "period_from": body.get("period_from", ""), "period_to": body.get("period_to", ""),
        "lines": raw_lines, "gross": gross, "escalation": escalation,
        "net_payable": money(D(gross) + D(escalation)), "prev_certified_amount": 0,
        "status": "draft", "notes": str(body.get("notes", ""))[:500],
        "created_by": user["id"], "created_at": datetime.now().replace(tzinfo=None),
        "history": _hist({}, "created", user), "submitted_by": "", "submitted_by_name": "",
        "approved_by": "", "approved_by_name": "", "paid_amount": 0, "rejection_note": "",
    }
    await db.client_bills.insert_one(dict(doc))
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "create", "entity": "client_bill", "entity_id": doc["id"],
        "project_id": project["id"], "summary": f"Created client bill {doc['bill_no']} — ₹{doc['net_payable']:,.2f}",
    })
    return clean(doc)


@router.post("/bills/client/{bill_id}/submit")
async def submit_client_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_client:write"))):
    bill = await _client_bill_or_404(bill_id)
    if bill["status"] != "draft":
        raise HTTPException(status_code=409, detail="Only a draft bill can be submitted")
    bill["status"] = "submitted"
    bill["submitted_by"] = user["id"]
    bill["submitted_by_name"] = user["name"]
    bill["history"] = _hist(bill, "submitted", user)
    await db.client_bills.replace_one({"id": bill_id}, bill)
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "submit", "entity": "client_bill", "entity_id": bill_id,
        "project_id": bill["project_id"], "summary": f"Submitted client bill {bill['bill_no']}",
    })
    return clean(bill)


@router.post("/bills/client/{bill_id}/approve")
async def approve_client_bill(bill_id: str, user: dict[str, Any] = Depends(require("bill_client:approve"))):
    bill = await _client_bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] != "submitted":
        raise HTTPException(status_code=409, detail="Client bill must be submitted before approval")
    ensure_not_self(user, bill, "submitted_by")
    bill["status"] = "approved"
    bill["approved_by"] = user["id"]
    bill["approved_by_name"] = user["name"]
    bill["history"] = _hist(bill, "approved", user)
    await db.client_bills.replace_one({"id": bill_id}, bill)
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "approve", "entity": "client_bill", "entity_id": bill_id,
        "project_id": bill["project_id"], "summary": f"Approved client bill {bill['bill_no']} — ₹{bill['net_payable']:,.2f}",
    })
    return clean(bill)


@router.post("/bills/client/{bill_id}/receipt")
async def record_receipt(bill_id: str, body: dict[str, Any],
                         user: dict[str, Any] = Depends(require("accounting:write"))):
    from routers.accounting import create_voucher_doc

    bill = await _client_bill_or_404(bill_id)
    await visible_project(bill["project_id"], user)
    if bill["status"] not in ("approved", "paid"):
        raise HTTPException(status_code=409, detail="Receipt can only be recorded against an approved client bill")
    amount = money(body.get("amount", 0))
    remaining = money(D(bill["net_payable"]) - D(bill.get("paid_amount")))
    if amount <= 0 or amount > remaining + 0.005:
        raise HTTPException(status_code=422, detail=f"Amount must be positive and within the outstanding ₹{remaining:,.2f}")
    project = await db.projects.find_one({"id": bill["project_id"]})
    voucher = await create_voucher_doc({
        "voucher_type": "receipt", "project_id": bill["project_id"], "party": project.get("client", "Client"),
        "party_type": "client", "head": "income", "amount": amount,
        "mode": body.get("mode", "bank"), "date": body.get("date", ""),
        "narration": f"Receipt against {bill['bill_no']}", "bill_ref": bill["id"],
    }, user)
    bill["paid_amount"] = money(D(bill.get("paid_amount")) + D(amount))
    if float(bill["paid_amount"]) >= float(bill["net_payable"]) - 0.005:
        bill["status"] = "paid"
    bill["history"] = _hist(bill, "receipt", user, f"₹{amount:,.2f} via {voucher['voucher_no']}")
    await db.client_bills.replace_one({"id": bill_id}, bill)
    return clean(bill)
