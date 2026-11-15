"""GST invoices (purchase / sales) with automatic CGST+SGST / IGST split, GST registers,
GSTR-1 / GSTR-3B style summaries with Excel export, and project inventory
(stock receipts from purchase invoices, issues / consumption with no negative stock)."""

import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.audit import audit, now
from lib.authz import require, scoped_project_ids, visible_project
from lib.calc import D, line_amount, money, qty
from lib.dates import today_iso
from lib.db import db
from lib.reports_xlsx import xlsx_workbook
from models.erp import GstInvoiceCreate, StockLevelSet, StockMoveCreate, clean

router = APIRouter()

GST_RATES = {0, 5, 12, 18, 28}
GSTIN_RX = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")


def _invoice_totals(lines: list[dict[str, Any]], interstate: bool) -> dict[str, float]:
    taxable = D(0)
    tax = D(0)
    for ln in lines:
        taxable += D(ln["taxable"])
        tax += D(ln["tax"])
    igst = money(tax) if interstate else 0.0
    cgst = 0.0 if interstate else money(tax / 2)
    sgst = 0.0 if interstate else money(D(money(tax)) - D(cgst))
    return {"taxable": money(taxable), "cgst": cgst, "sgst": sgst, "igst": igst,
            "total_tax": money(tax), "total": money(taxable + D(money(tax)))}


async def _stock_balance(project_id: str, material_id: str) -> float:
    bal = D(0)
    async for m in db.stock_moves.find({"project_id": project_id, "material_id": material_id}):
        bal += D(m["qty"]) if m["move_type"] == "in" else -D(m["qty"])
    return qty(bal)


async def _insert_move(user: dict[str, Any], project_id: str, material: dict[str, Any], move_type: str,
                       q: float, rate: float, date: str, ref: str, remarks: str, unit: str = "") -> dict[str, Any]:
    doc = {"id": str(uuid.uuid4()), "project_id": project_id, "material_id": material["id"],
           "material_name": material["name"], "unit": unit, "move_type": move_type,
           "qty": qty(q), "rate": money(rate), "value": line_amount(q, rate), "date": date or today_iso(),
           "ref": ref[:80], "remarks": remarks[:300], "created_by_name": user["name"], "created_at": now()}
    await db.stock_moves.insert_one(dict(doc))
    if move_type == "in":  # a receipt fulfils open purchase requests for this material, oldest first
        left = D(doc["qty"])
        async for pr in db.purchase_requests.find({"project_id": project_id, "material_id": material["id"],
                                                    "status": {"$in": ["pending", "approved"]}}).sort("created_at", 1):
            if left <= 0:
                break
            need = D(pr["qty"]) - D(pr.get("received_qty", 0))
            take = min(need, left)
            left -= take
            got = qty(D(pr.get("received_qty", 0)) + take)
            upd: dict[str, Any] = {"received_qty": got, "last_receipt_ref": doc["ref"]}
            if got >= pr["qty"]:
                upd |= {"status": "received", "received_at": now()}
            await db.purchase_requests.update_one({"id": pr["id"]}, {"$set": upd})
    return doc


# ------------------------------------------------------------------ invoices

@router.post("/gst/invoices")
async def create_invoice(body: GstInvoiceCreate, user: dict[str, Any] = Depends(require("gst:write"))):
    if body.invoice_type not in ("purchase", "sales"):
        raise HTTPException(status_code=422, detail="Invoice type must be purchase or sales")
    if not body.invoice_no.strip() or not body.party.strip():
        raise HTTPException(status_code=422, detail="Invoice number and party are required")
    gstin = body.party_gstin.strip().upper()
    if gstin and not GSTIN_RX.match(gstin):
        raise HTTPException(status_code=422, detail="GSTIN format is invalid (15 characters, e.g. 27ABCDE1234F1Z5)")
    if body.project_id:
        await visible_project(body.project_id, user)
    if await db.gst_invoices.find_one({"invoice_type": body.invoice_type, "invoice_no": body.invoice_no.strip(),
                                       "party": {"$regex": f"^{re.escape(body.party.strip())}$", "$options": "i"}}):
        raise HTTPException(status_code=409, detail="This invoice number is already recorded for this party")
    if not body.lines:
        raise HTTPException(status_code=422, detail="Add at least one line")
    lines = []
    for ln in body.lines:
        if ln.qty <= 0 or ln.rate < 0:
            raise HTTPException(status_code=422, detail="Line quantity must be positive and rate non-negative")
        if ln.gst_rate not in GST_RATES:
            raise HTTPException(status_code=422, detail="GST rate must be 0, 5, 12, 18 or 28%")
        taxable = line_amount(ln.qty, ln.rate)
        lines.append({**ln.model_dump(), "qty": qty(ln.qty), "rate": money(ln.rate), "taxable": taxable,
                      "tax": money(D(taxable) * D(ln.gst_rate) / 100)})
    mats: dict[str, dict[str, Any]] = {}
    for ln in lines:
        if ln["material_id"]:
            if body.invoice_type == "purchase" and not body.project_id:
                raise HTTPException(status_code=422, detail="Choose a project to receive material into stock")
            m = await db.master_data.find_one({"id": ln["material_id"], "type": "material"})
            if not m:
                raise HTTPException(status_code=422, detail="Material not found in Master Data")
            mats[m["id"]] = m
    project_name = ""
    if body.project_id:
        p = await db.projects.find_one({"id": body.project_id}, {"code": 1, "name": 1})
        project_name = f"{p['code']} — {p['name']}" if p else ""
    date = body.date or today_iso()
    doc = {**body.model_dump(exclude={"lines"}), "id": str(uuid.uuid4()), "invoice_no": body.invoice_no.strip(),
           "party": body.party.strip(), "party_gstin": gstin, "date": date, "month": date[:7], "lines": lines,
           "project_name": project_name, **_invoice_totals(lines, body.interstate),
           "created_by_name": user["name"], "created_at": now()}
    await db.gst_invoices.insert_one(dict(doc))
    if body.invoice_type == "purchase":
        for ln in lines:
            if ln["material_id"]:
                await _insert_move(user, body.project_id, mats[ln["material_id"]], "in", ln["qty"], ln["rate"], date,
                                   f"PUR {doc['invoice_no']}", f"Received from {doc['party']}", ln["unit"])
    await audit(user, "create", "gst_invoice", doc["id"], body.project_id,
                f"{body.invoice_type.title()} invoice {doc['invoice_no']} — {doc['party']} — ₹{doc['total']:,.2f} (GST ₹{doc['total_tax']:,.2f})")
    return clean(doc)


async def _invoices(invoice_type: str, month: str, project_id: str, user: dict[str, Any]) -> list[dict[str, Any]]:
    q: dict[str, Any] = {}
    if invoice_type:
        q["invoice_type"] = invoice_type
    if month:
        q["month"] = month
    if project_id:
        await visible_project(project_id, user)
        q["project_id"] = project_id
    return [clean(r) for r in await db.gst_invoices.find(q).sort("date", 1).to_list(5000)]


@router.get("/gst/invoices")
async def list_invoices(invoice_type: str = "", month: str = "", project_id: str = "",
                        user: dict[str, Any] = Depends(require("gst:read"))):
    return await _invoices(invoice_type, month, project_id, user)


def _set_off(out_tax: dict[str, float], itc: dict[str, float]) -> tuple[dict[str, float], dict[str, float]]:
    """GST ITC utilisation order (Sec. 49/49A): IGST credit → IGST, then CGST, then SGST;
    CGST credit → CGST, then IGST; SGST credit → SGST, then IGST. CGST↔SGST never cross."""
    due = {k: D(out_tax[k]) for k in ("igst", "cgst", "sgst")}
    cr = {k: D(itc[k]) for k in ("igst", "cgst", "sgst")}

    def use(src: str, dst: str) -> None:
        amt = min(cr[src], due[dst])
        cr[src] -= amt
        due[dst] -= amt

    for dst in ("igst", "cgst", "sgst"):
        use("igst", dst)
    use("cgst", "cgst")
    use("cgst", "igst")
    use("sgst", "sgst")
    use("sgst", "igst")
    return {k: money(v) for k, v in due.items()}, {k: money(v) for k, v in cr.items()}


def _summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    def tot(kind: str) -> dict[str, float]:
        sel = [r for r in rows if r["invoice_type"] == kind]
        return {k: money(sum(D(r[k]) for r in sel)) for k in ("taxable", "cgst", "sgst", "igst", "total_tax", "total")} | {"count": len(sel)}

    out_tax, itc = tot("sales"), tot("purchase")
    net, carry = _set_off(out_tax, itc)
    by_rate: dict[float, dict[str, float]] = {}
    for r in rows:
        if r["invoice_type"] != "sales":
            continue
        for ln in r["lines"]:
            slot = by_rate.setdefault(ln["gst_rate"], {"taxable": 0.0, "tax": 0.0})
            slot["taxable"] = money(D(slot["taxable"]) + D(ln["taxable"]))
            slot["tax"] = money(D(slot["tax"]) + D(ln["tax"]))
    return {"output": out_tax, "itc": itc, "net_payable": net | {"total": money(sum(D(v) for v in net.values()))},
            "itc_carry_forward": carry,
            "sales_by_rate": [{"gst_rate": k, **v} for k, v in sorted(by_rate.items())]}


@router.get("/gst/summary")
async def gst_summary(month: str = "", user: dict[str, Any] = Depends(require("gst:read"))):
    return _summary(await _invoices("", month, "", user)) | {"month": month}


@router.get("/gst/export.xlsx")
async def gst_export(month: str = "", user: dict[str, Any] = Depends(require("gst:read"))):
    from routers.reports import _download

    rows = await _invoices("", month, "", user)
    s = _summary(rows)
    cols = ["Invoice No", "Date", "Party", "GSTIN", "Place", "Taxable", "CGST", "SGST", "IGST", "Total"]

    def reg(kind: str) -> list[list[Any]]:
        return [[r["invoice_no"], r["date"], r["party"], r["party_gstin"], "Inter-state" if r["interstate"] else "Intra-state",
                 r["taxable"], r["cgst"], r["sgst"], r["igst"], r["total"]] for r in rows if r["invoice_type"] == kind]

    def totals(kind: str) -> list[Any]:
        t = s["output" if kind == "sales" else "itc"]
        return ["Total", "", "", "", "", t["taxable"], t["cgst"], t["sgst"], t["igst"], t["total"]]

    label = month or "All periods"
    sheets = [
        {"name": "GSTR-1 Sales", "title": f"Outward supplies register — {label}", "columns": cols, "rows": reg("sales"),
         "money_cols": [5, 6, 7, 8, 9], "totals": totals("sales")},
        {"name": "Purchase ITC", "title": f"Inward supplies / input tax credit — {label}", "columns": cols, "rows": reg("purchase"),
         "money_cols": [5, 6, 7, 8, 9], "totals": totals("purchase")},
        {"name": "GSTR-3B", "title": f"GSTR-3B summary — {label}", "columns": ["Head", "CGST", "SGST", "IGST"],
         "rows": [["Output tax (3.1)", s["output"]["cgst"], s["output"]["sgst"], s["output"]["igst"]],
                  ["Eligible ITC (4)", s["itc"]["cgst"], s["itc"]["sgst"], s["itc"]["igst"]],
                  ["Net tax payable", s["net_payable"]["cgst"], s["net_payable"]["sgst"], s["net_payable"]["igst"]],
                  ["ITC carried forward", s["itc_carry_forward"]["cgst"], s["itc_carry_forward"]["sgst"], s["itc_carry_forward"]["igst"]]],
         "money_cols": [1, 2, 3]},
        {"name": "Rate-wise sales", "title": "Outward supplies by GST rate", "columns": ["GST rate %", "Taxable", "Tax"],
         "rows": [[r["gst_rate"], r["taxable"], r["tax"]] for r in s["sales_by_rate"]], "money_cols": [1, 2]},
    ]
    return _download(xlsx_workbook(sheets), f"GST_{month or 'all'}.xlsx",
                     "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


# ------------------------------------------------------------------ inventory

@router.get("/inventory/stock")
async def stock(project_id: str = "", user: dict[str, Any] = Depends(require("inventory:read"))):
    ids = [project_id] if project_id else await scoped_project_ids(user)
    if project_id:
        await visible_project(project_id, user)
    agg: dict[tuple[str, str], dict[str, Any]] = {}
    async for m in db.stock_moves.find({"project_id": {"$in": ids}}):
        k = (m["project_id"], m["material_id"])
        a = agg.setdefault(k, {"project_id": m["project_id"], "material_id": m["material_id"], "material_name": m["material_name"],
                               "unit": m.get("unit", ""), "received": D(0), "issued": D(0), "in_value": D(0)})
        if m["move_type"] == "in":
            a["received"] += D(m["qty"])
            a["in_value"] += D(m["value"])
        else:
            a["issued"] += D(m["qty"])
    levels = {(lv["project_id"], lv["material_id"]): lv async for lv in db.stock_levels.find({"project_id": {"$in": ids}})}
    for k, lv in levels.items():  # a minimum set on a material never received still counts (balance 0)
        agg.setdefault(k, {"project_id": k[0], "material_id": k[1], "material_name": lv["material_name"], "unit": "",
                           "received": D(0), "issued": D(0), "in_value": D(0)})
    open_prs = {(r["project_id"], r["material_id"]): r["pr_no"] async for r in db.purchase_requests.find(
        {"project_id": {"$in": ids}, "status": {"$in": ["pending", "approved"]}}, {"project_id": 1, "material_id": 1, "pr_no": 1})}
    out = []
    for k, a in agg.items():
        avg = a["in_value"] / a["received"] if a["received"] else D(0)
        bal = a["received"] - a["issued"]
        min_qty = qty(levels[k]["min_qty"]) if k in levels else 0.0
        out.append({**a, "received": qty(a["received"]), "issued": qty(a["issued"]), "balance": qty(bal),
                    "avg_rate": money(avg), "value": money(bal * avg), "in_value": money(a["in_value"]),
                    "min_qty": min_qty, "low": min_qty > 0 and qty(bal) <= min_qty,
                    "shortfall": qty(max(D(0), D(min_qty) - bal)) if min_qty > 0 else 0.0,
                    "open_pr_no": open_prs.get(k, "")})
    return sorted(out, key=lambda r: r["material_name"])


@router.put("/inventory/min-level")
async def set_min_level(body: StockLevelSet, user: dict[str, Any] = Depends(require("inventory:write"))):
    project = await visible_project(body.project_id, user)
    if body.min_qty < 0:
        raise HTTPException(status_code=422, detail="Minimum level cannot be negative")
    m = await db.master_data.find_one({"id": body.material_id, "type": "material"})
    if not m:
        raise HTTPException(status_code=422, detail="Material not found in Master Data")
    await db.stock_levels.update_one(
        {"project_id": body.project_id, "material_id": body.material_id},
        {"$set": {"min_qty": qty(body.min_qty), "material_name": m["name"], "updated_by_name": user["name"], "updated_at": now()}},
        upsert=True)
    await audit(user, "update", "stock_level", body.material_id, body.project_id,
                f"Minimum stock for {m['name']} at {project['code']} set to {qty(body.min_qty)}")
    return {"ok": True}


@router.get("/inventory/alerts")
async def stock_alerts(user: dict[str, Any] = Depends(require("inventory:read"))):
    """Materials at or below their minimum level across every project the caller can see."""
    rows = [r for r in await stock("", user) if r["low"]]
    codes = {p["id"]: p["code"] async for p in db.projects.find({"id": {"$in": list({r["project_id"] for r in rows})}}, {"id": 1, "code": 1})}
    return [{**r, "project_code": codes.get(r["project_id"], "")} for r in rows]


@router.get("/inventory/moves")
async def moves(project_id: str, user: dict[str, Any] = Depends(require("inventory:read"))):
    await visible_project(project_id, user)
    return [clean(r) for r in await db.stock_moves.find({"project_id": project_id}).sort("created_at", -1).to_list(1000)]


@router.post("/inventory/moves")
async def create_move(body: StockMoveCreate, user: dict[str, Any] = Depends(require("inventory:write"))):
    project = await visible_project(body.project_id, user)
    if body.move_type not in ("in", "out"):
        raise HTTPException(status_code=422, detail="Movement must be receipt (in) or issue (out)")
    if body.qty <= 0:
        raise HTTPException(status_code=422, detail="Quantity must be positive")
    m = await db.master_data.find_one({"id": body.material_id, "type": "material"})
    if not m:
        raise HTTPException(status_code=422, detail="Material not found in Master Data")
    rate = body.rate
    if body.move_type == "out":
        bal = await _stock_balance(body.project_id, body.material_id)
        if body.qty > bal:
            raise HTTPException(status_code=422, detail=f"Insufficient stock: only {bal} available")
        st = [s for s in await stock(body.project_id, user) if s["material_id"] == body.material_id]
        rate = st[0]["avg_rate"] if st else 0
    elif rate <= 0:
        raise HTTPException(status_code=422, detail="Receipt rate must be positive")
    last = await db.stock_moves.find_one({"project_id": body.project_id, "material_id": body.material_id, "unit": {"$ne": ""}})
    doc = await _insert_move(user, body.project_id, m, body.move_type, body.qty, rate, body.date, body.ref, body.remarks,
                             last["unit"] if last else "")
    await audit(user, "create", "stock_move", doc["id"], body.project_id,
                f"Stock {'receipt' if body.move_type == 'in' else 'issue'}: {doc['qty']} {m['name']} at {project['code']}")
    return clean(doc)
