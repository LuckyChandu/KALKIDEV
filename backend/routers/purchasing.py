"""Purchase requests (one-click from reorder alerts; approve → auto-received by stock receipts)
and material consumption check: BOQ executed qty × material norm vs actual issues."""

import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.agg import approved_cum_by_boq, boq_items
from lib.audit import audit, now
from lib.authz import ensure_not_self, require, scoped_project_ids, visible_project
from lib.calc import D, qty
from lib.db import db
from models.erp import MaterialNormCreate, PurchaseRequestCreate, clean

router = APIRouter()

OPEN = ["pending", "approved"]


# ------------------------------------------------------------------ purchase requests

@router.get("/purchase-requests")
async def list_prs(project_id: str = "", status: str = "", user: dict[str, Any] = Depends(require("inventory:read"))):
    if project_id:
        await visible_project(project_id, user)
        ids = [project_id]
    else:
        ids = await scoped_project_ids(user)
    q: dict[str, Any] = {"project_id": {"$in": ids}}
    if status == "open":
        q["status"] = {"$in": OPEN}
    elif status:
        q["status"] = status
    rows = await db.purchase_requests.find(q).sort("created_at", -1).to_list(1000)
    return [clean(r) for r in rows]


@router.post("/purchase-requests")
async def create_pr(body: PurchaseRequestCreate, user: dict[str, Any] = Depends(require("inventory:write"))):
    project = await visible_project(body.project_id, user)
    if body.qty <= 0:
        raise HTTPException(status_code=422, detail="Quantity must be positive")
    m = await db.master_data.find_one({"id": body.material_id, "type": "material"})
    if not m:
        raise HTTPException(status_code=422, detail="Material not found in Master Data")
    dup = await db.purchase_requests.find_one({"project_id": body.project_id, "material_id": body.material_id, "status": {"$in": OPEN}})
    if dup:
        raise HTTPException(status_code=409, detail=f"{dup['pr_no']} is already open for {m['name']} on this project")
    last = await db.stock_moves.find_one({"project_id": body.project_id, "material_id": body.material_id, "unit": {"$ne": ""}})
    seq = await db.purchase_requests.count_documents({}) + 1
    doc = {"id": str(uuid.uuid4()), "pr_no": f"PR-{seq:04d}", "project_id": body.project_id, "project_code": project["code"],
           "material_id": m["id"], "material_name": m["name"], "unit": last["unit"] if last else "", "qty": qty(body.qty),
           "received_qty": 0.0, "required_by": body.required_by, "remarks": body.remarks[:300],
           "source": body.source if body.source in ("manual", "reorder_alert") else "manual", "status": "pending",
           "requested_by": user["id"], "requested_by_name": user["name"], "created_at": now(),
           "decided_by_name": "", "decided_at": None, "last_receipt_ref": ""}
    await db.purchase_requests.insert_one(dict(doc))
    await audit(user, "create", "purchase_request", doc["id"], body.project_id,
                f"{doc['pr_no']}: {doc['qty']} {doc['unit']} {m['name']} for {project['code']} ({doc['source'].replace('_', ' ')})")
    return clean(doc)


async def _decide(pr_id: str, user: dict[str, Any], new_status: str) -> dict[str, Any]:
    pr = await db.purchase_requests.find_one({"id": pr_id})
    if not pr:
        raise HTTPException(status_code=404, detail="Purchase request not found")
    await visible_project(pr["project_id"], user)
    if pr["status"] != "pending":
        raise HTTPException(status_code=422, detail="Only pending requests can be approved or rejected")
    ensure_not_self(user, pr, "requested_by")
    await db.purchase_requests.update_one({"id": pr_id}, {"$set": {"status": new_status, "decided_by_name": user["name"], "decided_at": now()}})
    await audit(user, {"approved": "approve", "rejected": "reject"}[new_status], "purchase_request", pr_id, pr["project_id"], f"{pr['pr_no']} {new_status}")
    return clean(await db.purchase_requests.find_one({"id": pr_id}))


@router.post("/purchase-requests/{pr_id}/approve")
async def approve_pr(pr_id: str, user: dict[str, Any] = Depends(require("purchase:approve"))):
    return await _decide(pr_id, user, "approved")


@router.post("/purchase-requests/{pr_id}/reject")
async def reject_pr(pr_id: str, user: dict[str, Any] = Depends(require("purchase:approve"))):
    return await _decide(pr_id, user, "rejected")


# ------------------------------------------------------------------ material norms & consumption

@router.get("/inventory/norms")
async def list_norms(project_id: str, user: dict[str, Any] = Depends(require("inventory:read"))):
    await visible_project(project_id, user)
    return [clean(r) for r in await db.material_norms.find({"project_id": project_id, "active": True}).to_list(1000)]


@router.post("/inventory/norms")
async def upsert_norm(body: MaterialNormCreate, user: dict[str, Any] = Depends(require("inventory:write"))):
    project = await visible_project(body.project_id, user)
    if body.qty_per_unit < 0:
        raise HTTPException(status_code=422, detail="Norm cannot be negative")
    b = await db.boq_items.find_one({"id": body.boq_item_id, "project_id": body.project_id})
    if not b:
        raise HTTPException(status_code=422, detail="BOQ item not in this project")
    m = await db.master_data.find_one({"id": body.material_id, "type": "material"})
    if not m:
        raise HTTPException(status_code=422, detail="Material not found in Master Data")
    key = {"project_id": body.project_id, "boq_item_id": b["id"], "material_id": m["id"]}
    if body.qty_per_unit == 0:  # zero = remove the norm (soft)
        await db.material_norms.update_one(key, {"$set": {"active": False, "updated_at": now()}})
    else:
        await db.material_norms.update_one(key, {"$set": {
            "qty_per_unit": float(D(body.qty_per_unit)), "active": True, "boq_serial": b.get("serial_no"),
            "boq_description": b.get("description", ""), "boq_unit": b.get("unit", ""), "material_name": m["name"],
            "updated_by_name": user["name"], "updated_at": now()}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
    await audit(user, "update", "material_norm", m["id"], body.project_id,
                f"Norm {m['name']} = {body.qty_per_unit} per {b.get('unit', '')} of BOQ {b.get('serial_no')} at {project['code']}")
    return {"ok": True}


def _first_word(s: str) -> str:
    words = [w for w in re.findall(r"[a-z]+", s.lower()) if len(w) > 2 and w not in {"the", "and", "for", "with"}]
    return words[0] if words else ""


@router.get("/inventory/norm-suggestions")
async def norm_suggestions(project_id: str, user: dict[str, Any] = Depends(require("inventory:read"))):
    """Material components from rate analyses linked to this project's BOQ items, matched to a
    stock material when the component's key word appears in the material name (e.g. 'cement')."""
    await visible_project(project_id, user)
    boq = await boq_items(project_id)
    by_est = {b.get("estimate_item_id"): b for b in boq if b.get("estimate_item_id")}
    by_id = {b["id"]: b for b in boq}
    mats = await db.master_data.find({"type": "material", "active": True}).to_list(500)
    out = []
    async for ra in db.rate_analyses.find({"project_id": project_id}):
        b = by_id.get(ra.get("boq_item_id", "")) or by_est.get(ra.get("estimate_item_id", ""))
        if not b:
            continue
        for c in ra.get("components", []):
            if c.get("category") != "material":
                continue
            kw = _first_word(c.get("description", ""))
            m = next((m for m in mats if kw and kw in m["name"].lower()), None)
            if m:
                out.append({"boq_item_id": b["id"], "boq_serial": b.get("serial_no"), "material_id": m["id"], "material_name": m["name"],
                            "qty_per_unit": c.get("qty", 0), "component": c.get("description", ""), "component_unit": c.get("unit", ""),
                            "rate_analysis": ra.get("title", "")})
    return out


@router.get("/inventory/consumption")
async def consumption(project_id: str, tolerance_pct: float = 3.0, user: dict[str, Any] = Depends(require("inventory:read"))):
    await visible_project(project_id, user)
    executed = await approved_cum_by_boq(project_id)
    norms = await db.material_norms.find({"project_id": project_id, "active": True}).to_list(1000)
    issued: dict[str, Any] = {}
    units: dict[str, str] = {}
    async for mv in db.stock_moves.find({"project_id": project_id}):
        if mv.get("unit"):
            units.setdefault(mv["material_id"], mv["unit"])
        if mv["move_type"] == "out":
            issued[mv["material_id"]] = D(issued.get(mv["material_id"], 0)) + D(mv["qty"])
    mats: dict[str, dict[str, Any]] = {}
    for n in norms:
        e = D(executed.get(n["boq_item_id"], 0))
        theo = e * D(n["qty_per_unit"])
        r = mats.setdefault(n["material_id"], {"material_id": n["material_id"], "material_name": n["material_name"], "theoretical": D(0), "lines": []})
        r["theoretical"] += theo
        r["lines"].append({"boq_serial": n.get("boq_serial"), "boq_description": n.get("boq_description", ""), "boq_unit": n.get("boq_unit", ""),
                           "executed_qty": qty(e), "qty_per_unit": n["qty_per_unit"], "theoretical": qty(theo)})
    for mid in issued:  # issued with no norm → cannot be checked, still shown
        mats.setdefault(mid, {"material_id": mid, "material_name": (await db.master_data.find_one({"id": mid}) or {}).get("name", "?"),
                              "theoretical": D(0), "lines": []})
    out = []
    for mid, r in mats.items():
        theo, act = r["theoretical"], D(issued.get(mid, 0))
        var = act - theo
        pct = float(var / theo * 100) if theo else None
        if not r["lines"]:
            status = "no_norm"
        elif theo == 0:
            status = "no_progress" if act == 0 else "wastage"
        elif pct is not None and pct > tolerance_pct:
            status = "wastage"
        elif pct is not None and pct < -tolerance_pct:
            status = "under_issued"
        else:
            status = "within_limit"
        out.append({"material_id": mid, "material_name": r["material_name"], "unit": units.get(mid, ""), "theoretical": qty(theo),
                    "issued": qty(act), "variance": qty(var), "variance_pct": round(pct, 2) if pct is not None else None,
                    "status": status, "lines": r["lines"]})
    order = {"wastage": 0, "under_issued": 1, "no_norm": 2, "within_limit": 3, "no_progress": 4}
    return {"tolerance_pct": tolerance_pct, "rows": sorted(out, key=lambda x: (order[x["status"]], x["material_name"]))}


@router.post("/rate-analysis/{ra_id}/link")
async def link_rate_analysis(ra_id: str, boq_item_id: str, user: dict[str, Any] = Depends(require("estimate:write"))):
    """Link a rate analysis to a BOQ item and auto-create material norms from its material
    components (matched to stock materials by key word). Existing norms are not overwritten."""
    ra = await db.rate_analyses.find_one({"id": ra_id})
    if not ra:
        raise HTTPException(status_code=404, detail="Rate analysis not found")
    b = await db.boq_items.find_one({"id": boq_item_id})
    if not b or (ra.get("project_id") and ra["project_id"] != b["project_id"]):
        raise HTTPException(status_code=422, detail="BOQ item not in this rate analysis' project")
    project = await visible_project(b["project_id"], user)
    if ra.get("unit") and b.get("unit") and ra["unit"].lower() != b["unit"].lower():
        raise HTTPException(status_code=422, detail=f"Unit mismatch: rate analysis is per {ra['unit']}, BOQ item is per {b['unit']}")
    await db.rate_analyses.update_one({"id": ra_id}, {"$set": {"boq_item_id": b["id"], "project_id": b["project_id"]}})
    created = 0
    for s in await norm_suggestions(b["project_id"], user):
        if s["boq_item_id"] != b["id"]:
            continue
        key = {"project_id": b["project_id"], "boq_item_id": b["id"], "material_id": s["material_id"]}
        if await db.material_norms.find_one({**key, "active": True}):
            continue
        await db.material_norms.update_one(key, {"$set": {
            "qty_per_unit": float(D(s["qty_per_unit"])), "active": True, "boq_serial": b.get("serial_no"),
            "boq_description": b.get("description", ""), "boq_unit": b.get("unit", ""), "material_name": s["material_name"],
            "source": f"Rate analysis: {ra.get('title', '')}", "updated_by_name": user["name"], "updated_at": now()},
            "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
        created += 1
    await audit(user, "update", "rate_analysis", ra_id, b["project_id"],
                f"Linked '{ra.get('title', '')}' to BOQ {b.get('serial_no')} at {project['code']} — {created} material norms filled")
    return {"ok": True, "norms_created": created}
