"""Cross-module aggregations — the single source of truth for quantity/amount rollups so
estimates, MB, bills and dashboards can never disagree."""

from typing import Any

from lib.calc import D, money, qty
from lib.db import db

CERTIFIED_STATUSES = {"approved", "certified", "paid"}
EXECUTED_STATUSES = {"verified", "approved"}


async def tax_rates() -> dict[str, float]:
    """Effective statutory percentages from tax_config (version-controlled, editable)."""
    rows = await db.tax_config.find().to_list(100)
    return {r["key"]: float(r.get("rate_pct", 0)) for r in rows}


async def boq_items(project_id: str) -> list[dict[str, Any]]:
    return await db.boq_items.find({"project_id": project_id}).sort("serial_no", 1).to_list(1000)


async def approved_cum_by_boq(project_id: str) -> dict[str, float]:
    """Sum of current_qty across EXECUTED (verified/approved) MB sheets per BOQ item."""
    out: dict[str, float] = {}
    async for sheet in db.measurement_sheets.find(
        {"project_id": project_id, "status": {"$in": list(EXECUTED_STATUSES)}}
    ):
        key = sheet.get("boq_item_id", "")
        if key:
            out[key] = qty(D(out.get(key, 0)) + D(sheet.get("current_qty")))
    return out


async def certified_cum_by_boq(project_id: str, exclude_bill_id: str | None = None) -> dict[str, float]:
    """Sum of curr_qty across certified (approved/certified/paid) contractor bills per BOQ item."""
    query: dict[str, Any] = {"project_id": project_id, "status": {"$in": list(CERTIFIED_STATUSES)}}
    if exclude_bill_id:
        query["id"] = {"$ne": exclude_bill_id}
    out: dict[str, float] = {}
    async for bill in db.contractor_bills.find(query):
        for line in bill.get("lines", []):
            key = line.get("boq_item_id", "")
            if key:
                out[key] = qty(D(out.get(key, 0)) + D(line.get("curr_qty")))
    return out


async def project_financials(project: dict[str, Any]) -> dict[str, Any]:
    """Financial + physical progress rollup used by dashboards, project page and reports."""
    pid = project["id"]
    boq = await boq_items(pid)
    approved_cum = await approved_cum_by_boq(pid)
    certified_cum = await certified_cum_by_boq(pid)

    boq_value = money(sum(D(b.get("amount")) for b in boq))
    executed_value = money(sum(D(approved_cum.get(b["id"], 0)) * D(b.get("rate")) for b in boq))
    executed_certified_value = money(sum(D(certified_cum.get(b["id"], 0)) * D(b.get("rate")) for b in boq))

    bills = await db.contractor_bills.find({"project_id": pid}).to_list(500)
    submitted_bills = [b for b in bills if b.get("status") != "draft"]
    approved_bills = [b for b in bills if b.get("status") in CERTIFIED_STATUSES]
    certified_gross = money(sum(D(b.get("gross")) for b in approved_bills))
    contractor_payables = money(
        sum(D(b.get("net_payable")) - D(b.get("paid_amount")) for b in approved_bills)
    )

    client_bills = await db.client_bills.find({"project_id": pid}).to_list(500)
    client_certified = money(
        sum(D(b.get("gross")) + D(b.get("escalation")) for b in client_bills
            if b.get("status") in CERTIFIED_STATUSES)
    )

    vouchers = await db.vouchers.find({"project_id": pid}).to_list(2000)
    payments_out = money(sum(D(v.get("amount")) for v in vouchers if v.get("voucher_type") == "payment"))
    receipts_in = money(sum(D(v.get("amount")) for v in vouchers if v.get("voucher_type") == "receipt"))
    expenses = money(sum(D(v.get("amount")) for v in vouchers if v.get("head") == "expense"))
    incomes = money(sum(D(v.get("amount")) for v in vouchers if v.get("head") == "income"))

    contract_value = D(project.get("contract_value"))
    physical_pct = round(float(D(executed_value) / D(boq_value) * 100), 1) if D(boq_value) > 0 else 0.0
    financial_pct = round(float(D(executed_certified_value) / contract_value * 100), 1) if contract_value > 0 else 0.0

    estimates = await db.estimates.count_documents({"project_id": pid})
    open_mb = await db.measurement_sheets.count_documents(
        {"project_id": pid, "status": {"$nin": list(EXECUTED_STATUSES) + ["rejected"]}}
    )
    pending_bills = len([b for b in bills if b.get("status") in {"submitted", "checked"}])

    return {
        "boq_value": boq_value,
        "executed_value": executed_value,
        "certified_value": executed_certified_value,
        "certified_gross": certified_gross,
        "contractor_payable": contractor_payables,
        "client_certified": client_certified,
        "payments_out": payments_out,
        "receipts_in": receipts_in,
        "expenses": expenses,
        "incomes": incomes,
        # receivable counts only receipts settled against certified client bills (advances are liabilities)
        "receivable": money(max(D(0), D(client_certified) - sum(
            D(v.get("amount")) for v in vouchers if v.get("voucher_type") == "receipt" and v.get("bill_ref")))),
        "payable": contractor_payables,
        "physical_pct": min(physical_pct, 100.0),
        "financial_pct": min(financial_pct, 100.0),
        "bill_count": len(bills),
        "submitted_bills": len(submitted_bills),
        "approved_bills": len(approved_bills),
        "estimate_count": estimates,
        "open_mb": open_mb,
        "pending_bills": pending_bills,
        "boq_items": len(boq),
    }


async def reference_score_data() -> list[dict[str, Any]]:
    return await db.reference_items.find({"active": True}).to_list(2000)
