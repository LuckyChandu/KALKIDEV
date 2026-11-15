"""Estimates, BOQ and the rate-analysis engine.

Estimate lifecycle: draft → pending_verification → verified → approved.
Approval materializes the items into the project BOQ — the single source of truth that
MB, contractor billing, client billing and accounting all read from.
"""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from lib.authz import ensure_not_self, require, visible_project
from lib.calc import D, entry_qty, line_amount, money, qty
from lib.db import db
from models.erp import (
    Estimate,
    EstimateCreate,
    EstimateItem,
    EstimateItemCreate,
    EstimateItemPatch,
    RateAnalysis,
    RateAnalysisCreate,
    RateComponent,
    clean,
)

router = APIRouter()


def recalc(est: dict[str, Any]) -> dict[str, Any]:
    items = est.get("items", [])
    subtotal = money(sum(D(i.get("amount")) for i in items))
    contingency = money(D(subtotal) * D(est.get("contingency_pct", 0)) / 100)
    est["subtotal"] = subtotal
    est["contingency"] = contingency
    est["grand_total"] = money(D(subtotal) + D(contingency))
    return est


def recalc_item(item: dict[str, Any]) -> dict[str, Any]:
    if any(D(item.get(k)) > 0 for k in ("length", "breadth", "height_depth")):
        item["calculated_qty"] = entry_qty(item.get("length"), item.get("breadth"), item.get("height_depth"), item.get("nos", 1))
    elif D(item.get("nos", 0)) > 1:
        item["calculated_qty"] = qty(D(item.get("calculated_qty", 0)) * D(item.get("nos", 1)))
    item["amount"] = line_amount(item.get("calculated_qty"), item.get("approved_rate"))
    return item


async def _estimate_or_404(estimate_id: str) -> dict[str, Any]:
    est = await db.estimates.find_one({"id": estimate_id})
    if not est:
        raise HTTPException(status_code=404, detail="Estimate not found")
    return est


async def _project_estimate(estimate_id: str, user: dict[str, Any]) -> dict[str, Any]:
    est = await _estimate_or_404(estimate_id)
    await visible_project(est["project_id"], user)
    return est


async def _audit(user: dict[str, Any], action: str, est: dict[str, Any], summary: str) -> None:
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": action, "entity": "estimate", "entity_id": est["id"],
        "project_id": est["project_id"], "summary": summary,
    })


@router.get("/estimates")
async def list_estimates(project_id: str = "", user: dict[str, Any] = Depends(require("estimate:read"))):
    query: dict[str, Any] = {"status": {"$ne": "deleted"}}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    else:
        from lib.authz import project_scope_query

        scope = project_scope_query(user)
        if scope:
            ids = await db.projects.find(scope, {"id": 1}).to_list(2000)
            query["project_id"] = {"$in": [r["id"] for r in ids]}
    rows = await db.estimates.find(query).sort("created_at", -1).to_list(300)
    return [clean(r) for r in rows]


@router.get("/estimates/{estimate_id}", response_model=Estimate)
async def get_estimate(estimate_id: str, user: dict[str, Any] = Depends(require("estimate:read"))):
    est = await _project_estimate(estimate_id, user)
    return clean(est)


@router.post("/estimates", response_model=Estimate)
async def create_estimate(body: EstimateCreate, user: dict[str, Any] = Depends(require("estimate:write"))):
    project = await visible_project(body.project_id, user)
    count = await db.estimates.count_documents({"project_id": body.project_id})
    doc = body.model_dump()
    doc["id"] = str(uuid.uuid4())
    doc["estimate_no"] = f"EST-{project['code']}-{count + 1:02d}"
    doc["title"] = doc["title"] or f"{body.type.replace('_', ' ').title()} Estimate"
    doc["status"] = "draft"
    doc["version"] = 1
    doc["items"] = []
    doc["created_by"] = user["id"]
    doc["created_at"] = datetime.now().replace(tzinfo=None)
    doc["history"] = [{"action": "created", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    recalc(doc)
    await db.estimates.insert_one(dict(doc))
    await _audit(user, "create", doc, f"Created {doc['estimate_no']} ({body.type})")
    return clean(doc)


@router.post("/estimates/{estimate_id}/items", response_model=Estimate)
async def add_item(estimate_id: str, body: EstimateItemCreate, user: dict[str, Any] = Depends(require("estimate:write"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Items can only be edited while the estimate is in draft")
    item = body.model_dump()
    item["id"] = str(uuid.uuid4())
    item["serial_no"] = len(est.get("items", [])) + 1
    item["amount"] = 0
    if item["calculated_qty"] is None:
        item["calculated_qty"] = 0
    recalc_item(item)
    est["items"] = est.get("items", []) + [item]
    recalc(est)
    await db.estimates.replace_one({"id": estimate_id}, est)
    await _audit(user, "update", est, f"Added item {item['serial_no']}: {item['description'][:60]}")
    return clean(est)


@router.patch("/estimates/{estimate_id}/items/{item_id}", response_model=Estimate)
async def patch_item(estimate_id: str, item_id: str, body: EstimateItemPatch,
                     user: dict[str, Any] = Depends(require("estimate:write"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Items can only be edited while the estimate is in draft")
    items = est.get("items", [])
    target = next((i for i in items if i["id"] == item_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Estimate item not found")
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if "calculated_qty" not in updates:
        updates.pop("calculated_qty", None)
    target.update(updates)
    recalc_item(target)
    items = [item if item["id"] != item_id else target for item in items]
    est["items"] = items
    recalc(est)
    await db.estimates.replace_one({"id": estimate_id}, est)
    await _audit(user, "update", est, f"Edited item {target['serial_no']}: {', '.join(updates.keys())}")
    return clean(est)


@router.delete("/estimates/{estimate_id}/items/{item_id}", response_model=Estimate)
async def delete_item(estimate_id: str, item_id: str, user: dict[str, Any] = Depends(require("estimate:write"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Items can only be edited while the estimate is in draft")
    est["items"] = [i for i in est.get("items", []) if i["id"] != item_id]
    for n, item in enumerate(est["items"], 1):
        item["serial_no"] = n
    recalc(est)
    await db.estimates.replace_one({"id": estimate_id}, est)
    await _audit(user, "update", est, "Removed an estimate item")
    return clean(est)


@router.post("/estimates/{estimate_id}/submit", response_model=Estimate)
async def submit_estimate(estimate_id: str, user: dict[str, Any] = Depends(require("estimate:write"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Only a draft estimate can be submitted")
    if not est.get("items"):
        raise HTTPException(status_code=422, detail="Add at least one item before submitting")
    est["status"] = "pending_verification"
    est["submitted_by"] = user["id"]
    est["submitted_by_name"] = user["name"]
    est["history"] = est.get("history", []) + [{"action": "submitted", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    await db.estimates.replace_one({"id": estimate_id}, est)
    await _audit(user, "submit", est, f"Submitted {est['estimate_no']} for verification (₹{est['grand_total']:,.2f})")
    return clean(est)


@router.post("/estimates/{estimate_id}/verify", response_model=Estimate)
async def verify_estimate(estimate_id: str, user: dict[str, Any] = Depends(require("estimate:verify"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] != "pending_verification":
        raise HTTPException(status_code=409, detail="Estimate must be pending verification")
    ensure_not_self(user, est, "submitted_by")
    est["status"] = "verified"
    est["verified_by"] = user["id"]
    est["verified_by_name"] = user["name"]
    est["history"] = est.get("history", []) + [{"action": "verified", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    await db.estimates.replace_one({"id": estimate_id}, est)
    await _audit(user, "verify", est, f"Verified {est['estimate_no']}")
    return clean(est)


@router.post("/estimates/{estimate_id}/approve", response_model=Estimate)
async def approve_estimate(estimate_id: str, user: dict[str, Any] = Depends(require("estimate:approve"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] not in ("verified", "pending_verification"):
        raise HTTPException(status_code=409, detail="Estimate must be verified before approval")
    ensure_not_self(user, est, "submitted_by")
    est["status"] = "approved"
    est["approved_by"] = user["id"]
    est["approved_by_name"] = user["name"]
    est["approved_at"] = datetime.now().replace(tzinfo=None)
    est["history"] = est.get("history", []) + [{"action": "approved", "by": user["name"], "at": datetime.now().isoformat(), "note": ""}]
    await db.estimates.replace_one({"id": estimate_id}, est)

    # Materialize into the BOQ — the project-wide single source of truth. A revised estimate
    # updates its parent's BOQ rows in place (same item ids) so MB sheets and bills stay linked.
    lineage = [estimate_id] + ([est["parent_estimate_id"]] if est.get("parent_estimate_id") else [])
    existing = {
        b["estimate_item_id"]: b
        for b in await db.boq_items.find({"estimate_id": {"$in": lineage}}).to_list(1000)
    }
    if est.get("parent_estimate_id"):
        await db.estimates.update_one({"id": est["parent_estimate_id"]}, {"$set": {"status": "superseded"}})
    keep: set[str] = set()
    for n, item in enumerate(est["items"], 1):
        keep.add(item["id"])
        old = existing.get(item["id"], {})
        boq_doc = {
            "id": old.get("id", str(uuid.uuid4())),
            "project_id": est["project_id"], "estimate_id": estimate_id, "estimate_item_id": item["id"],
            "serial_no": n, "item_code": item.get("department_item_code") or item.get("sor_ref", ""),
            "description": item["description"], "unit": item["unit"],
            "qty": item["calculated_qty"], "rate": item["approved_rate"], "amount": item["amount"],
            "rate_source": item.get("rate_source", "SOR"), "doc_ref": item.get("doc_ref", ""),
            "is_variation": est["type"] in ("variation", "extra"), "active": True,
            "synced_at": datetime.now().replace(tzinfo=None),
        }
        await db.boq_items.replace_one({"id": boq_doc["id"]}, boq_doc, upsert=True)
    for eid, old in existing.items():
        if eid not in keep and old.get("active", True):
            await db.boq_items.update_one({"id": old["id"]}, {"$set": {"active": False}})

    await _audit(user, "approve", est, f"Approved {est['estimate_no']} — BOQ synced ({len(est['items'])} items, ₹{est['grand_total']:,.2f})")
    return clean(est)


@router.post("/estimates/{estimate_id}/reject", response_model=Estimate)
async def reject_estimate(estimate_id: str, note: str = "Returned for correction",
                          user: dict[str, Any] = Depends(require("estimate:verify"))):
    est = await _project_estimate(estimate_id, user)
    if est["status"] not in ("pending_verification", "verified"):
        raise HTTPException(status_code=409, detail="Only a pending or verified estimate can be rejected")
    ensure_not_self(user, est, "submitted_by")
    est["status"] = "rejected"
    est["rejection_note"] = note[:300]
    est["history"] = est.get("history", []) + [{"action": "rejected", "by": user["name"], "at": datetime.now().isoformat(), "note": note[:200]}]
    await db.estimates.replace_one({"id": estimate_id}, est)
    await _audit(user, "reject", est, f"Returned {est['estimate_no']}: {note[:120]}")
    return clean(est)


@router.post("/estimates/{estimate_id}/revise", response_model=Estimate)
async def revise_estimate(estimate_id: str, user: dict[str, Any] = Depends(require("estimate:write"))):
    """Create a Revised Estimate (next version) from an approved one. Item ids are kept so
    the comparison and the BOQ sync can line items up."""
    src = await _project_estimate(estimate_id, user)
    if src["status"] != "approved":
        raise HTTPException(status_code=409, detail="Only an approved estimate can be revised")
    if await db.estimates.find_one({"parent_estimate_id": estimate_id, "status": {"$nin": ["approved", "superseded"]}}):
        raise HTTPException(status_code=409, detail="A revision of this estimate is already in progress")
    count = await db.estimates.count_documents({"project_id": src["project_id"]})
    project = await db.projects.find_one({"id": src["project_id"]})
    doc = {
        **{k: v for k, v in src.items() if k != "_id"},
        "id": str(uuid.uuid4()),
        "estimate_no": f"EST-{project['code']}-{count + 1:02d}",
        "type": "revised",
        "title": f"Revised Estimate v{int(src.get('version', 1)) + 1} — {src.get('title', '')}"[:120],
        "status": "draft", "version": int(src.get("version", 1)) + 1, "parent_estimate_id": estimate_id,
        "items": [dict(i) for i in src.get("items", [])],
        "submitted_by": "", "submitted_by_name": "", "verified_by": "", "verified_by_name": "",
        "approved_by": "", "approved_by_name": "", "approved_at": None, "rejection_note": "",
        "created_by": user["id"], "created_at": datetime.now().replace(tzinfo=None),
        "history": [{"action": "created", "by": user["name"], "at": datetime.now().isoformat(), "note": f"Revision of {src['estimate_no']}"}],
    }
    await db.estimates.insert_one(dict(doc))
    await _audit(user, "create", doc, f"Created {doc['estimate_no']} as revision v{doc['version']} of {src['estimate_no']}")
    return clean(doc)


@router.get("/estimates/{estimate_id}/compare")
async def compare_estimate(estimate_id: str, user: dict[str, Any] = Depends(require("estimate:read"))):
    new = await _project_estimate(estimate_id, user)
    if not new.get("parent_estimate_id"):
        raise HTTPException(status_code=422, detail="This estimate has no earlier version to compare with")
    old = await _estimate_or_404(new["parent_estimate_id"])
    old_items = {i["id"]: i for i in old.get("items", [])}
    new_items = {i["id"]: i for i in new.get("items", [])}
    rows = []
    for iid in list(old_items) + [i for i in new_items if i not in old_items]:
        o, n = old_items.get(iid), new_items.get(iid)
        base = n or o
        change = "added" if not o else "removed" if not n else (
            "changed" if (D(o["calculated_qty"]) != D(n["calculated_qty"]) or D(o["approved_rate"]) != D(n["approved_rate"])) else "same")
        rows.append({
            "item_id": iid, "description": base["description"], "unit": base["unit"],
            "item_code": base.get("department_item_code") or base.get("sor_ref", ""),
            "old_qty": o["calculated_qty"] if o else 0, "new_qty": n["calculated_qty"] if n else 0,
            "old_rate": o["approved_rate"] if o else 0, "new_rate": n["approved_rate"] if n else 0,
            "old_amount": o["amount"] if o else 0, "new_amount": n["amount"] if n else 0,
            "diff_amount": money(D(n["amount"] if n else 0) - D(o["amount"] if o else 0)), "change": change,
        })
    return {
        "old": {"id": old["id"], "estimate_no": old["estimate_no"], "version": old.get("version", 1), "grand_total": old["grand_total"]},
        "new": {"id": new["id"], "estimate_no": new["estimate_no"], "version": new.get("version", 1), "grand_total": new["grand_total"]},
        "rows": rows,
        "diff_total": money(D(new["grand_total"]) - D(old["grand_total"])),
    }


# ------------------------------------------------------------------ secure deletion (token-gated, soft delete)

@router.post("/estimates/{estimate_id}/delete-token")
async def issue_delete_token(estimate_id: str, user: dict[str, Any] = Depends(require("user:manage"))):
    import secrets as _s

    est = await _project_estimate(estimate_id, user)
    if est["status"] in ("approved", "superseded", "deleted"):
        raise HTTPException(status_code=409, detail="Approved or BOQ-linked estimates cannot be deleted — revise them instead")
    await db.deletion_tokens.update_many({"estimate_id": estimate_id, "status": "issued"}, {"$set": {"status": "revoked"}})
    doc = {"id": str(uuid.uuid4()), "token": f"DEL-{_s.token_hex(4).upper()}", "estimate_id": estimate_id,
           "estimate_no": est["estimate_no"], "status": "issued", "issued_by_name": user["name"],
           "used_by_name": "", "created_at": datetime.now().replace(tzinfo=None)}
    await db.deletion_tokens.insert_one(dict(doc))
    await _audit(user, "issue_delete_token", est, f"Issued deletion token for {est['estimate_no']}")
    return clean(doc)


@router.post("/estimates/{estimate_id}/delete")
async def delete_estimate(estimate_id: str, token: str = Query(...), user: dict[str, Any] = Depends(require("estimate:write"))):
    est = await _project_estimate(estimate_id, user)
    tok = await db.deletion_tokens.find_one({"token": token.strip().upper(), "estimate_id": estimate_id, "status": "issued"})
    if not tok:
        raise HTTPException(status_code=403, detail="Invalid, used or revoked deletion token")
    if est["status"] in ("approved", "superseded", "deleted"):
        raise HTTPException(status_code=409, detail="This estimate can no longer be deleted")
    await db.estimates.update_one({"id": estimate_id}, {"$set": {"status": "deleted", "status_before_delete": est["status"],
                                                                  "deleted_by_name": user["name"], "deleted_at": datetime.now().replace(tzinfo=None)}})
    await db.deletion_tokens.update_one({"id": tok["id"]}, {"$set": {"status": "used", "used_by_name": user["name"]}})
    await _audit(user, "delete", est, f"Deleted {est['estimate_no']} with token {tok['token']} (recoverable)")
    return {"ok": True}


@router.get("/deletion-tokens")
async def list_delete_tokens(user: dict[str, Any] = Depends(require("user:manage"))):
    rows = await db.deletion_tokens.find().sort("created_at", -1).to_list(100)
    return [clean(r) for r in rows]


@router.post("/deletion-tokens/{token_id}/revoke")
async def revoke_delete_token(token_id: str, user: dict[str, Any] = Depends(require("user:manage"))):
    tok = await db.deletion_tokens.find_one({"id": token_id})
    if not tok:
        raise HTTPException(status_code=404, detail="Token not found")
    if tok["status"] == "issued":
        await db.deletion_tokens.update_one({"id": token_id}, {"$set": {"status": "revoked"}})
        summary = f"Revoked deletion token {tok['token']}"
    elif tok["status"] == "used":
        est = await _estimate_or_404(tok["estimate_id"])
        await db.estimates.update_one({"id": est["id"]}, {"$set": {"status": est.get("status_before_delete", "draft")}})
        await db.deletion_tokens.update_one({"id": token_id}, {"$set": {"status": "rolled_back"}})
        summary = f"Rolled back deletion of {tok['estimate_no']} — estimate restored"
    else:
        raise HTTPException(status_code=409, detail=f"Token already {tok['status']}")
    await db.audit_logs.insert_one({"id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
                                    "user_name": user["name"], "action": "revoke", "entity": "deletion_token",
                                    "entity_id": token_id, "project_id": "", "summary": summary})
    return {"ok": True, "summary": summary}


# ------------------------------------------------------------------ rate analysis

def compute_rate(ra: dict[str, Any]) -> dict[str, Any]:
    comps = ra.get("components", [])

    def sub(cat: str) -> float:
        return money(sum(D(c.get("amount")) for c in comps if c.get("category") == cat))

    material, labour, equipment = sub("material"), sub("labour"), sub("equipment")
    other = money(
        sub("transport") + sub("lead_lift") + sub("other")
        + D(ra.get("transport")) + D(ra.get("loading_unloading")) + D(ra.get("royalty"))
    )
    wastage = money(material * D(ra.get("wastage_pct")) / 100)
    cost = money(material + labour + equipment + other + wastage)
    overhead = money(cost * D(ra.get("overhead_pct")) / 100)
    profit = money(cost * D(ra.get("profit_pct")) / 100)
    taxable = money(cost + overhead + profit)
    tax = money(taxable * D(ra.get("tax_pct")) / 100)
    cess = money(taxable * D(ra.get("cess_pct")) / 100)
    ra.update({
        "subtotal_material": material, "subtotal_labour": labour,
        "subtotal_equipment": equipment, "subtotal_other": other,
        "computed_rate": money(taxable + tax + cess),
    })
    return ra


@router.get("/rate-analysis")
async def list_rate_analysis(project_id: str = "", estimate_item_id: str = "",
                             user: dict[str, Any] = Depends(require("estimate:read"))):
    query: dict[str, Any] = {}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    if estimate_item_id:
        query["estimate_item_id"] = estimate_item_id
    rows = await db.rate_analyses.find(query).sort("created_at", -1).to_list(300)
    return [clean(r) for r in rows]


@router.post("/rate-analysis", response_model=RateAnalysis)
async def create_rate_analysis(body: RateAnalysisCreate, user: dict[str, Any] = Depends(require("estimate:write"))):
    if body.project_id:
        await visible_project(body.project_id, user)
    doc = body.model_dump()
    doc["id"] = str(uuid.uuid4())
    doc["status"] = "draft"
    doc["created_by"] = user["id"]
    doc["created_by_name"] = user["name"]
    doc["created_at"] = datetime.now().replace(tzinfo=None)
    for c in doc["components"]:
        c["amount"] = line_amount(c.get("qty"), c.get("rate"))
    compute_rate(doc)
    await db.rate_analyses.insert_one(dict(doc))
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "create", "entity": "rate_analysis", "entity_id": doc["id"],
        "project_id": body.project_id,
        "summary": f"Rate analysis '{body.title}' → ₹{doc['computed_rate']:,.2f}",
    })
    return clean(doc)


@router.post("/rate-analysis/{ra_id}/apply", response_model=Estimate)
async def apply_rate_analysis(ra_id: str, estimate_item_id: str = Query(...),
                              user: dict[str, Any] = Depends(require("estimate:write"))):
    ra = await db.rate_analyses.find_one({"id": ra_id})
    if not ra:
        raise HTTPException(status_code=404, detail="Rate analysis not found")
    est = await _estimate_or_404(estimate_item_id)
    await visible_project(est["project_id"], user)
    if est["status"] not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail="Rates can only be applied while the estimate is in draft")
    items = est.get("items", [])
    target = next((i for i in items if i["id"] == estimate_item_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Estimate item not found")
    target["approved_rate"] = ra["computed_rate"]
    target["rate_source"] = "Rate Analysis"
    target["rate_analysis_id"] = ra_id
    recalc_item(target)
    est["items"] = [i if i["id"] != estimate_item_id else target for i in items]
    recalc(est)
    await db.estimates.replace_one({"id": est["id"]}, est)
    await db.rate_analyses.update_one({"id": ra_id}, {"$set": {"status": "applied"}})
    await _audit(user, "update", est, f"Applied rate analysis '{ra['title']}' → ₹{ra['computed_rate']:,.2f} to item {target['serial_no']}")
    return clean(est)
