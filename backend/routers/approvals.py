"""Global approval queue: everything awaiting the next workflow action, with the
permission needed to act on it — the UI filters to what the signed-in role may do."""

from typing import Any

from fastapi import APIRouter, Depends

from lib.authz import project_scope_query, require
from lib.calc import D
from lib.db import db
from models.erp import clean

router = APIRouter()

ACTION_BY_STATE = {
    ("estimate", "pending_verification"): {"action": "verify", "endpoint": "verify"},
    ("estimate", "verified"): {"action": "approve", "endpoint": "approve"},
    ("mb_sheet", "submitted"): {"action": "verify", "endpoint": "verify"},
    ("mb_sheet", "verified"): {"action": "approve", "endpoint": "approve"},
    ("contractor_bill", "submitted"): {"action": "check", "endpoint": "check"},
    ("contractor_bill", "checked"): {"action": "approve", "endpoint": "approve"},
    ("contractor_bill", "approved"): {"action": "certify", "endpoint": "certify"},
    ("client_bill", "submitted"): {"action": "approve", "endpoint": "approve"},
}


@router.get("/approvals")
async def approval_queue(user: dict[str, Any] = Depends(require("dashboard:read"))):
    scope = project_scope_query(user)
    projects = await db.projects.find(scope, {"id": 1, "name": 1, "code": 1}).to_list(500)
    names = {p["id"]: f"{p.get('code', '')} — {p.get('name', '')}" for p in projects}
    ids = list(names.keys())

    def scoped(col: str) -> dict[str, Any]:
        return {"project_id": {"$in": ids}} if scope else {}

    items: list[dict[str, Any]] = []

    async for est in db.estimates.find({"status": {"$in": ["pending_verification", "verified"]}, **scoped("estimates")}):
        state = ACTION_BY_STATE.get(("estimate", est["status"]), {})
        items.append({
            "kind": "estimate", "id": est["id"], "project_id": est.get("project_id", ""),
            "project_name": names.get(est.get("project_id", ""), ""),
            "label": f"{est.get('estimate_no', '')} · {est.get('title', '')}",
            "stage": est["status"].replace("_", " ").title(),
            "action": state.get("action", ""), "amount": est.get("grand_total", 0),
            "created_at": est.get("created_at"), "actor": est.get("submitted_by_name", ""),
        })

    async for sheet in db.measurement_sheets.find({"status": {"$in": ["submitted", "verified"]}, **scoped("mb")}):
        state = ACTION_BY_STATE.get(("mb_sheet", sheet["status"]), {})
        items.append({
            "kind": "mb_sheet", "id": sheet["id"], "project_id": sheet.get("project_id", ""),
            "project_name": names.get(sheet.get("project_id", ""), ""),
            "label": f"{sheet.get('sheet_no', '')} · sheet qty {sheet.get('current_qty', 0)}",
            "stage": sheet["status"].title(), "action": state.get("action", ""), "amount": None,
            "created_at": sheet.get("created_at"), "actor": sheet.get("submitted_by_name", ""),
        })

    async for bill in db.contractor_bills.find({"status": {"$in": ["submitted", "checked", "approved"]}, **scoped("bills")}):
        state = ACTION_BY_STATE.get(("contractor_bill", bill["status"]), {})
        items.append({
            "kind": "contractor_bill", "id": bill["id"], "project_id": bill.get("project_id", ""),
            "project_name": names.get(bill.get("project_id", ""), ""),
            "label": f"{bill.get('bill_no', '')} · RA #{bill.get('ra_number', 1)}",
            "stage": bill["status"].title(), "action": state.get("action", ""),
            "amount": bill.get("net_payable", 0), "created_at": bill.get("created_at"),
            "actor": bill.get("submitted_by_name", ""),
        })

    async for bill in db.client_bills.find({"status": "submitted", **scoped("client_bills")}):
        state = ACTION_BY_STATE.get(("client_bill", "submitted"), {})
        items.append({
            "kind": "client_bill", "id": bill["id"], "project_id": bill.get("project_id", ""),
            "project_name": names.get(bill.get("project_id", ""), ""),
            "label": f"{bill.get('bill_no', '')} · client RA bill",
            "stage": "Submitted", "action": state.get("action", ""), "amount": bill.get("net_payable", 0),
            "created_at": bill.get("created_at"), "actor": bill.get("submitted_by_name", ""),
        })

    match_pending = await db.match_suggestions.count_documents({"status": "pending"})
    if match_pending:
        items.append({
            "kind": "reference_match", "id": "", "project_id": "", "project_name": "",
            "label": f"{match_pending} extracted items awaiting reference verification",
            "stage": "Pending", "action": "verify", "amount": None, "created_at": None, "actor": "",
        })

    items.sort(key=lambda i: (i.get("created_at") is not None, str(i.get("created_at") or "")), reverse=True)
    for item in items:
        if isinstance(item.get("amount"), (int, float)):
            item["amount"] = float(D(item["amount"]))
        item["kind_label"] = {"estimate": "Estimate", "mb_sheet": "Measurement Sheet",
                              "contractor_bill": "Contractor Bill", "client_bill": "Client Bill",
                              "reference_match": "Reference Match"}.get(item["kind"], item["kind"])
    return {"items": items, "count": len(items)}
