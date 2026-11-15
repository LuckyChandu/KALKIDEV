"""Project accounting: vouchers (payment / receipt / journal / debit / credit note),
party ledgers, income-expense rollups and budget-vs-actual."""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.authz import project_scope_query, require, visible_project
from lib.calc import D, money
from lib.db import db
from models.erp import VoucherCreate, clean

router = APIRouter()

VOUCHER_PREFIX = {
    "payment": "PCT", "receipt": "RCT", "journal": "JRN",
    "credit_note": "CRN", "debit_note": "DBN",
}


async def create_voucher_doc(body: dict[str, Any], user: dict[str, Any]) -> dict[str, Any]:
    """Shared by the accounting routes and the billing payment/receipt endpoints."""
    vtype = body.get("voucher_type", "payment")
    if vtype not in VOUCHER_PREFIX:
        raise HTTPException(status_code=422, detail="Unknown voucher type")
    amount = money(body.get("amount", 0))
    if amount <= 0:
        raise HTTPException(status_code=422, detail="Voucher amount must be positive")
    seq = await db.vouchers.count_documents({"voucher_type": vtype}) + 1
    project_id = body.get("project_id", "")
    project_name = ""
    if project_id:
        project = await db.projects.find_one({"id": project_id}, {"name": 1, "code": 1})
        project_name = f"{project['code']} — {project['name']}" if project else ""
    doc = {
        "id": str(uuid.uuid4()),
        "voucher_no": f"{VOUCHER_PREFIX[vtype]}-{seq:04d}",
        "voucher_type": vtype,
        "project_id": project_id,
        "project_name": project_name,
        "date": body.get("date", "") or datetime.now().strftime("%Y-%m-%d"),
        "party": str(body.get("party", ""))[:120],
        "party_type": body.get("party_type", "other"),
        "head": body.get("head", "expense"),
        "amount": amount,
        "mode": body.get("mode", "bank"),
        "narration": str(body.get("narration", ""))[:400],
        "bill_ref": body.get("bill_ref", ""),
        "created_by": user["id"],
        "created_by_name": user["name"],
        "created_at": datetime.now().replace(tzinfo=None),
    }
    await db.vouchers.insert_one(dict(doc))
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "create", "entity": "voucher", "entity_id": doc["id"],
        "project_id": project_id,
        "summary": f"{vtype.replace('_', ' ').title()} voucher {doc['voucher_no']} — ₹{amount:,.2f} to {doc['party']}",
    })
    return doc


def _scoped_voucher_query_removed() -> None:
    """(removed — scoping happens inline in each route via project_scope_query)"""
    return None


@router.get("/accounting/vouchers")
async def list_vouchers(project_id: str = "", voucher_type: str = "", limit: int = 300,
                        user: dict[str, Any] = Depends(require("accounting:read"))):
    query: dict[str, Any] = {}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    else:
        scope = project_scope_query(user)
        if scope:
            ids = [r["id"] for r in await db.projects.find(scope, {"id": 1}).to_list(2000)]
            query["project_id"] = {"$in": ids}
    if voucher_type:
        query["voucher_type"] = voucher_type
    rows = await db.vouchers.find(query).sort("created_at", -1).to_list(limit)
    return [clean(r) for r in rows]


@router.post("/accounting/vouchers")
async def create_voucher(body: VoucherCreate, user: dict[str, Any] = Depends(require("accounting:write"))):
    if body.project_id:
        await visible_project(body.project_id, user)
    doc = await create_voucher_doc(body.model_dump(), user)
    return clean(doc)


@router.get("/accounting/summary")
async def accounting_summary(user: dict[str, Any] = Depends(require("accounting:read"))):
    scope = project_scope_query(user)
    projects = await db.projects.find(scope).to_list(500)
    out = {"receivable": 0.0, "payable": 0.0, "income": 0.0, "expense": 0.0,
           "cash_in": 0.0, "cash_out": 0.0, "by_project": []}
    for project in projects:
        from lib.agg import project_financials

        fin = await project_financials(project)
        out["receivable"] = money(D(out["receivable"]) + D(fin["receivable"]))
        out["payable"] = money(D(out["payable"]) + D(fin["payable"]))
        out["income"] = money(D(out["income"]) + D(fin["incomes"]))
        out["expense"] = money(D(out["expense"]) + D(fin["expenses"]))
        out["cash_in"] = money(D(out["cash_in"]) + D(fin["receipts_in"]))
        out["cash_out"] = money(D(out["cash_out"]) + D(fin["payments_out"]))
        out["by_project"].append({
            "project_id": project["id"], "code": project["code"], "name": project["name"],
            "budget": project.get("contract_value", 0), "actual": fin["expenses"],
            "variance": money(D(project.get("contract_value", 0)) - D(fin["expenses"])),
        })
    return out


@router.get("/accounting/ledger")
async def party_ledger(party: str = "", project_id: str = "", user: dict[str, Any] = Depends(require("accounting:read"))):
    query: dict[str, Any] = {}
    if party:
        query["party"] = {"$regex": party.strip(), "$options": "i"}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    else:
        scope = project_scope_query(user)
        if scope:
            ids = [r["id"] for r in await db.projects.find(scope, {"id": 1}).to_list(2000)]
            query["project_id"] = {"$in": ids}
    rows = await db.vouchers.find(query).sort([("date", 1), ("created_at", 1)]).to_list(2000)
    balance = 0.0
    entries = []
    for v in rows:
        signed = D(v["amount"]) if v["voucher_type"] in ("receipt", "credit_note") else -D(v["amount"])
        balance = money(D(balance) + signed)
        e = clean(dict(v))
        e["balance"] = balance
        e["signed"] = float(signed)
        entries.append(e)
    return {"entries": entries, "closing_balance": balance}
