"""Stakeholder dashboards: portfolio KPIs, S-curve series, expense mix, bill funnel."""

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends

from lib.agg import project_financials, tax_rates
from lib.authz import project_scope_query, require
from lib.calc import D, money
from lib.db import db

router = APIRouter()


@router.get("/dashboard")
async def dashboard(user: dict[str, Any] = Depends(require("dashboard:read"))):
    scope = project_scope_query(user)
    projects = await db.projects.find(scope).sort("created_at", -1).to_list(500)
    tax = await tax_rates()

    kpis = {
        "total_projects": len(projects),
        "active_projects": len([p for p in projects if p.get("status") == "active"]),
        "completed_projects": len([p for p in projects if p.get("status") == "completed"]),
        "contract_value": 0.0, "estimated_value": 0.0, "executed_value": 0.0, "certified_value": 0.0,
        "payments_released": 0.0, "receivables": 0.0, "payables": 0.0,
        "bills_submitted": 0, "bills_approved": 0,
        "physical_progress": 0.0, "financial_progress": 0.0,
    }
    projects_out: list[dict[str, Any]] = []
    for project in projects:
        fin = await project_financials(project)
        kpis["contract_value"] = money(D(kpis["contract_value"]) + D(project.get("contract_value", 0)))
        kpis["executed_value"] = money(D(kpis["executed_value"]) + D(fin["executed_value"]))
        kpis["certified_value"] = money(D(kpis["certified_value"]) + D(fin["certified_value"]))
        kpis["payments_released"] = money(D(kpis["payments_released"]) + D(fin["payments_out"]))
        kpis["receivables"] = money(D(kpis["receivables"]) + D(fin["receivable"]))
        kpis["payables"] = money(D(kpis["payables"]) + D(fin["payable"]))
        kpis["bills_submitted"] += fin["submitted_bills"]
        kpis["bills_approved"] += fin["approved_bills"]
        projects_out.append({
            "id": project["id"], "code": project["code"], "name": project["name"],
            "status": project.get("status", ""), "client": project.get("client", ""),
            "contractor": project.get("contractor", ""),
            "contract_value": project.get("contract_value", 0),
            "executed_value": fin["executed_value"], "certified_value": fin["certified_value"],
            "physical_pct": fin["physical_pct"], "financial_pct": fin["financial_pct"],
            "receivable": fin["receivable"], "payable": fin["payable"],
            "open_mb": fin["open_mb"], "pending_bills": fin["pending_bills"],
            "start_date": project.get("start_date", ""), "completion_date": project.get("completion_date", ""),
        })
    # latest approved estimate value per project
    approved_estimates = await db.estimates.find({"status": "approved"}).to_list(500)
    latest_by_project: dict[str, float] = {}
    for est in approved_estimates:
        pid = est.get("project_id", "")
        latest_by_project[pid] = money(D(latest_by_project.get(pid, 0)) + D(est.get("grand_total", 0)))
    kpis["estimated_value"] = money(sum(D(v) for v in latest_by_project.values()))
    for p in projects_out:
        p["estimated_value"] = latest_by_project.get(p["id"], 0)
    if projects:
        kpis["physical_progress"] = round(sum(p["physical_pct"] for p in projects_out) / len(projects_out), 1)
        kpis["financial_progress"] = round(sum(p["financial_pct"] for p in projects_out) / len(projects_out), 1)

    # S-curve: monthly executed (from approved MB) and certified (from approved/certified bills)
    months: list[str] = []
    today = datetime.now()
    for i in range(7, -1, -1):
        m = (today.month - i - 1) % 12 + 1
        y = today.year + (today.month - i - 1) // 12
        months.append(f"{y}-{m:02d}")
    executed_by_month = {m: 0.0 for m in months}
    boq_rate_by_id: dict[str, tuple[str, float]] = {}
    for project in projects:
        async for b in db.boq_items.find({"project_id": project["id"]}, {"id": 1, "rate": 1}):
            boq_rate_by_id[b["id"]] = (project["id"], float(D(b.get("rate"))))
        async for sheet in db.measurement_sheets.find({"project_id": project["id"], "status": {"$in": ["verified", "approved"]}}):
            approved_at = sheet.get("approved_at") or sheet.get("created_at")
            if approved_at is None:
                continue
            if isinstance(approved_at, str):
                key = approved_at[:7]
            else:
                key = approved_at.strftime("%Y-%m")
            if key in executed_by_month and boq_rate_by_id.get(sheet.get("boq_item_id", "")):
                executed_by_month[key] = money(D(executed_by_month[key]) + D(sheet.get("current_qty")) * D(boq_rate_by_id[sheet["boq_item_id"]][1]))
    certified_by_month = {m: 0.0 for m in months}
    async for bill in db.contractor_bills.find({"status": {"$in": ["approved", "certified", "paid"]}}):
        if scope and bill.get("project_id") not in {p["id"] for p in projects}:
            continue
        at = bill.get("certified_at") or bill.get("created_at")
        key = (at.strftime("%Y-%m") if hasattr(at, "strftime") else str(at)[:7]) or ""
        if key in certified_by_month:
            certified_by_month[key] = money(D(certified_by_month[key]) + D(bill.get("gross")))
    scurve = [{"month": m, "executed": executed_by_month[m], "certified": certified_by_month[m],
               "planned": money(D(kpis["contract_value"]) * (i + 1) / len(months) * D("0.35"))}
              for i, m in enumerate(months)]

    expenses_by_project = []
    for p in projects_out:
        expenses_by_project.append({"name": p["code"], "amount": p["executed_value"]})

    status_counts = {"draft": 0, "submitted": 0, "checked": 0, "approved": 0, "certified": 0, "paid": 0}
    bill_query: dict[str, Any] = {}
    if scope:
        bill_query["project_id"] = {"$in": [p["id"] for p in projects]}
    async for bill in db.contractor_bills.find(bill_query, {"status": 1}):
        if bill.get("status") in status_counts:
            status_counts[bill["status"]] += 1

    return {
        "kpis": kpis, "projects": projects_out, "scurve": scurve,
        "expenses_by_project": expenses_by_project, "bill_status_counts": status_counts,
        "tax_rates": tax,
    }
