"""Report generation: print-ready PDF and Excel exports for BOQ, estimates, MB sheets,
RA bills, client bills, project cost reports and deviation statements."""

import io
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from lib.agg import approved_cum_by_boq, boq_items, certified_cum_by_boq, project_financials, tax_rates
from lib.authz import require, visible_project
from lib.calc import D, inr, money
from lib.db import db
from lib.reports_pdf import pdf_report
from lib.reports_xlsx import xlsx_workbook
from models.erp import clean

router = APIRouter()


async def _pdf(*args: Any, **kwargs: Any) -> bytes:
    """Every PDF picks up the organisation branding (logo, header, signatories, footer)."""
    from routers.config import get_branding

    return pdf_report(*args, branding=await get_branding(), **kwargs)


def _download(payload: bytes, filename: str, mime: str) -> StreamingResponse:
    return StreamingResponse(
        io.BytesIO(payload),
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _fmt(v: Any, dp: int = 2) -> str:
    try:
        return f"{float(v):,.{dp}f}"
    except (TypeError, ValueError):
        return str(v or "")


async def _project_header(project_id: str, user: dict[str, Any]) -> list[tuple[str, str]]:
    project = await visible_project(project_id, user)
    return [
        ("Project", f"{project['code']} — {project['name']}"),
        ("Client / Department", project.get("client") or "—"),
        ("Contractor", project.get("contractor") or "—"),
        ("Agreement No.", project.get("agreement_no") or "—"),
        ("Work Order No.", project.get("work_order_no") or "—"),
        ("Contract Value", inr(project.get("contract_value", 0))),
        ("Period", f"{project.get('start_date', '—')} to {project.get('completion_date', '—')}"),
    ]


# ------------------------------------------------------------------ BOQ

@router.get("/reports/boq/{project_id}")
async def export_boq(project_id: str, format: str = "pdf", user: dict[str, Any] = Depends(require("report:export"))):
    project = await visible_project(project_id, user)
    meta = await _project_header(project_id, user)
    boq = [b for b in await boq_items(project_id) if b.get("active", True)]
    approved = await approved_cum_by_boq(project_id)
    rows = [[b["serial_no"], b.get("item_code", ""), b["description"], b["unit"],
             _fmt(b.get("qty"), 3), _fmt(b.get("rate")), _fmt(b.get("amount")),
             _fmt(approved.get(b["id"], 0), 3)] for b in boq]
    totals_row = ["", "", "TOTAL", "", _fmt(sum(D(b.get("qty")) for b in boq), 3), "", _fmt(sum(D(b.get("amount")) for b in boq)), ""]
    base = project["code"].replace("/", "-") + "-BOQ"
    if format == "xlsx":
        payload = xlsx_workbook([{
            "name": "BOQ", "title": "BILL OF QUANTITIES (BOQ)", "meta": meta,
            "columns": ["S.No", "Item Code", "Description", "Unit", "Qty", "Rate (₹)", "Amount (₹)", "Executed Qty"],
            "rows": rows, "totals": totals_row, "money_cols": [5, 6], "qty_cols": [4, 7],
            "col_widths": [6, 12, 52, 8, 11, 12, 14, 11],
        }])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf("BILL OF QUANTITIES (BOQ)", f"Generated on {project.get('code')}", meta, [
        {"columns": ["S.No", "Item Code", "Description", "Unit", "Qty", "Rate (₹)", "Amount (₹)", "Exec. Qty"],
         "rows": rows, "totals": totals_row, "money_cols": {5, 6}, "aligns": ["C", "L", "L", "C", "R", "R", "R", "R"],
         "col_widths": [10, 22, 74, 12, 16, 18, 22, 18]},
    ], signatures=["Prepared By (QS)", "Checked By (AE)", "Approved By (EE)"],
        footer_note="Quantities as per approved detailed estimate. Executed quantities reflect approved measurement book entries.")
    return _download(payload, base + ".pdf", "application/pdf")


# ------------------------------------------------------------------ estimate / abstract

@router.get("/reports/estimate/{estimate_id}")
async def export_estimate(estimate_id: str, format: str = "pdf", user: dict[str, Any] = Depends(require("report:export"))):
    est = await db.estimates.find_one({"id": estimate_id})
    if not est:
        return _download(b"not found", "missing.pdf", "application/pdf")
    await visible_project(est["project_id"], user)
    project = await db.projects.find_one({"id": est["project_id"]})
    meta = await _project_header(est["project_id"], user) + [
        ("Estimate No.", est.get("estimate_no", "")), ("Type", est.get("type", "").replace("_", " ").title()),
        ("Status", est.get("status", "").title()), ("Version", f"v{est.get('version', 1)}"),
    ]
    rows = [[i["serial_no"], i.get("department_item_code") or i.get("sor_ref", ""), i["description"],
             i.get("unit", ""), _fmt(i.get("calculated_qty"), 3), _fmt(i.get("approved_rate")), _fmt(i.get("amount"))]
            for i in est.get("items", [])]
    total_row = ["", "", "SUBTOTAL", "", "", "", _fmt(est.get("subtotal"))]
    base = est.get("estimate_no", "estimate").replace("/", "-")
    blocks = [
        {"heading": "Detailed Measurement & Rate Breakup", "columns": ["S.No", "Item Code", "Description", "Unit", "Qty", "Rate (₹)", "Amount (₹)"],
         "rows": rows, "totals": total_row, "money_cols": {5, 6}, "aligns": ["C", "L", "L", "C", "R", "R", "R"],
         "col_widths": [10, 20, 72, 12, 16, 18, 24]},
        {"heading": "Abstract of Cost", "columns": ["Component", "Amount (₹)"],
         "rows": [["Cost of work", est.get("subtotal", 0)], [f"Contingencies @ {est.get('contingency_pct', 0)}%", est.get("contingency", 0)]],
         "totals": ["GRAND TOTAL", est.get("grand_total", 0)], "money_cols": {1}, "aligns": ["L", "R"], "col_widths": [120, 52]},
    ]
    if format == "xlsx":
        payload = xlsx_workbook([
            {"name": "Estimate", "title": f"{est.get('title', 'Estimate').upper()}", "meta": meta,
             "columns": ["S.No", "Item Code", "Description", "Unit", "Qty", "Rate (₹)", "Amount (₹)"],
             "rows": rows, "totals": total_row, "money_cols": [5, 6], "qty_cols": [4], "col_widths": [6, 14, 52, 8, 11, 12, 14]},
            {"name": "Abstract", "title": "ABSTRACT OF COST", "columns": ["Component", "Amount (₹)"],
             "rows": [["Cost of work", est.get("subtotal", 0)], [f"Contingencies @ {est.get('contingency_pct', 0)}%", est.get("contingency", 0)]],
             "totals": ["GRAND TOTAL", est.get("grand_total", 0)], "money_cols": [1], "col_widths": [60, 20]},
        ])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf(est.get("title", "Detailed Estimate").upper(),
                         f"Estimate {est.get('estimate_no', '')} — {est.get('status', '').title()}",
                         meta, blocks, signatures=["Prepared By", "Checked By (AE)", "Approved By (EE)"])
    return _download(payload, base + ".pdf", "application/pdf")


# ------------------------------------------------------------------ MB sheet

@router.get("/reports/mb/{sheet_id}")
async def export_mb(sheet_id: str, format: str = "pdf", user: dict[str, Any] = Depends(require("report:export"))):
    sheet = await db.measurement_sheets.find_one({"id": sheet_id})
    if not sheet:
        return _download(b"not found", "missing.pdf", "application/pdf")
    await visible_project(sheet["project_id"], user)
    boq = await db.boq_items.find_one({"id": sheet["boq_item_id"]}) or {}
    project = await db.projects.find_one({"id": sheet["project_id"]}) or {}
    meta = [
        ("Project", f"{project.get('code', '')} — {project.get('name', '')}"),
        ("Measurement Book", f"{sheet.get('mb_book_no', '')} / Sheet {sheet.get('sheet_no', '')}"),
        ("BOQ Item", f"[{boq.get('item_code', '')}] {boq.get('description', '')}"),
        ("Unit / Rate", f"{boq.get('unit', '')} @ {inr(boq.get('rate', 0))}"),
        ("Date of Measurement", sheet.get("date", "")),
        ("Status", sheet.get("status", "").title()),
    ]
    rows = [[e.get("no"), e.get("description", ""), _fmt(e.get("length"), 2), _fmt(e.get("breadth"), 2),
             _fmt(e.get("depth"), 2), _fmt(e.get("nos"), 2), _fmt(e.get("qty"), 3)]
            for e in sheet.get("entries", [])]
    summary = [["Previous quantity", _fmt(sheet.get("previous_qty"), 3)],
               ["Current sheet quantity", _fmt(sheet.get("current_qty"), 3)],
               ["Cumulative quantity", _fmt(sheet.get("cumulative_qty"), 3)],
               ["Balance quantity (BOQ)", _fmt(sheet.get("balance_qty"), 3)]]
    base = f"{project.get('code', 'MB')}-{sheet.get('sheet_no', 'sheet')}".replace("/", "-")
    if format == "xlsx":
        payload = xlsx_workbook([{
            "name": "MB Sheet", "title": "MEASUREMENT BOOK (FORM CPWD-23)", "meta": meta,
            "columns": ["No", "Description", "L (m)", "B (m)", "D/H (m)", "Nos", "Qty"],
            "rows": rows, "money_cols": [], "qty_cols": [2, 3, 4, 5, 6], "col_widths": [5, 50, 10, 10, 10, 8, 12],
        }])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf("MEASUREMENT BOOK (FORM CPWD-23)", f"{sheet.get('mb_book_no', '')} — Sheet {sheet.get('sheet_no', '')}", meta, [
        {"heading": "Measurements", "columns": ["No", "Description", "L (m)", "B (m)", "D/H (m)", "Nos", "Qty"],
         "rows": rows, "totals": ["", "", "", "", "", "TOTAL", _fmt(sheet.get("current_qty"), 3)],
         "money_cols": set(), "aligns": ["C", "L", "R", "R", "R", "R", "R"], "col_widths": [10, 82, 18, 18, 18, 14, 20]},
        {"heading": "Quantity Summary", "columns": ["Particulars", "Quantity"], "rows": summary,
         "money_cols": set(), "aligns": ["L", "R"], "col_widths": [120, 60]},
    ], signatures=["Junior Engineer", "Assistant Engineer", "Executive Engineer"],
        footer_note="Recorded measurements are locked once approved; corrections require a fresh measurement sheet.")
    return _download(payload, base + ".pdf", "application/pdf")


# ------------------------------------------------------------------ RA bill

@router.get("/reports/contractor-bill/{bill_id}")
async def export_contractor_bill(bill_id: str, format: str = "pdf", user: dict[str, Any] = Depends(require("report:export"))):
    bill = await db.contractor_bills.find_one({"id": bill_id})
    if not bill:
        return _download(b"not found", "missing.pdf", "application/pdf")
    await visible_project(bill["project_id"], user)
    project = await db.projects.find_one({"id": bill["project_id"]}) or {}
    meta = await _project_header(bill["project_id"], user) + [
        ("Bill No.", f"{bill.get('bill_no', '')} ({bill.get('bill_type', 'RA')} Bill #{bill.get('ra_number', 1)})"),
        ("Billing Period", f"{bill.get('period_from', '—')} to {bill.get('period_to', '—')}"),
        ("Status", bill.get("status", "").title()),
    ]
    rows = [[l.get("serial_no"), f"[{l.get('item_code', '')}] {l.get('description', '')}", l.get("unit", ""),
             _fmt(l.get("prev_qty"), 3), _fmt(l.get("curr_qty"), 3), _fmt(l.get("cum_qty"), 3),
             _fmt(l.get("rate")), _fmt(l.get("amount"))] for l in bill.get("lines", [])]
    ded = bill.get("deductions", {})
    ded_rows = []
    for key, label in (("retention", "Retention Money"), ("tds_it", "TDS under IT Act"),
                       ("gst_tds", "GST-TDS"), ("labour_cess", "Labour Welfare Cess")):
        if D(ded.get(key)) > 0:
            ded_rows.append([f"{label} @ {ded.get(key.replace('_pct', '') + '_pct', 0)}%", ded.get(key)])
    if D(ded.get("advance_recovery")) > 0:
        ded_rows.append(["Advance Recovery", ded.get("advance_recovery")])
    for o in ded.get("others", []):
        if D(o.get("amount")) > 0:
            ded_rows.append([o.get("label", "Other deduction"), o.get("amount")])
    base = bill.get("bill_no", "bill").replace("/", "-")
    if format == "xlsx":
        payload = xlsx_workbook([
            {"name": "Bill", "title": f"RUNNING ACCOUNT BILL — {bill.get('bill_no', '')}", "meta": meta,
             "columns": ["S.No", "Description", "Unit", "Prev Qty", "Curr Qty", "Cum Qty", "Rate (₹)", "Amount (₹)"],
             "rows": rows, "totals": ["", "GROSS TOTAL", "", "", "", "", "", bill.get("gross", 0)],
             "money_cols": [6, 7], "qty_cols": [3, 4, 5], "col_widths": [6, 52, 8, 11, 11, 11, 12, 14]},
            {"name": "Deductions", "title": "STATUTORY DEDUCTIONS & NET PAYABLE", "meta": [],
             "columns": ["Particulars", "Amount (₹)"],
             "rows": [["Gross value of work", bill.get("gross", 0)]] + ded_rows,
             "totals": ["NET PAYABLE", bill.get("net_payable", 0)], "money_cols": [1], "col_widths": [60, 20]},
        ])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf(
        f"RUNNING ACCOUNT BILL — {bill.get('bill_no', '')}" if bill.get("bill_type") == "RA" else f"FINAL BILL — {bill.get('bill_no', '')}",
        f"Bill #{bill.get('ra_number', 1)} · {bill.get('period_from', '')} to {bill.get('period_to', '')}", meta, [
            {"heading": "Bill of Quantities Billed", "columns": ["S.No", "Description", "Unit", "Prev Qty", "Curr Qty", "Cum Qty", "Rate (₹)", "Amount (₹)"],
             "rows": rows, "totals": ["", "GROSS TOTAL", "", "", "", "", "", bill.get("gross", 0)],
             "money_cols": {6, 7}, "aligns": ["C", "L", "C", "R", "R", "R", "R", "R"], "col_widths": [9, 70, 11, 15, 15, 15, 17, 22]},
            {"heading": "Statutory Deductions", "columns": ["Particulars", "Amount (₹)"], "rows": ded_rows,
             "money_cols": {1}, "aligns": ["L", "R"], "col_widths": [130, 50]},
            {"heading": "Net Payable Certificate", "columns": ["Particulars", "Amount (₹)"],
             "rows": [["Gross value of work done", bill.get("gross", 0)],
                      ["Less: total deductions", -D(ded.get("total", 0))],
                      ["Already certified (previous bills)", bill.get("prev_certified_amount", 0)]],
             "totals": ["NET PAYABLE THIS BILL", bill.get("net_payable", 0)], "money_cols": {1}, "aligns": ["L", "R"], "col_widths": [130, 50]},
        ], signatures=["Billing Engineer", "Assistant Engineer", "Executive Engineer"],
        footer_note="Certified quantities are locked from future bills. Deduction percentages as per effective statutory configuration.")
    return _download(payload, base + ".pdf", "application/pdf")


# ------------------------------------------------------------------ client bill

@router.get("/reports/client-bill/{bill_id}")
async def export_client_bill(bill_id: str, format: str = "pdf", user: dict[str, Any] = Depends(require("report:export"))):
    bill = await db.client_bills.find_one({"id": bill_id})
    if not bill:
        return _download(b"not found", "missing.pdf", "application/pdf")
    await visible_project(bill["project_id"], user)
    project = await db.projects.find_one({"id": bill["project_id"]}) or {}
    meta = await _project_header(bill["project_id"], user) + [
        ("Client Bill No.", bill.get("bill_no", "")), ("Status", bill.get("status", "").title()),
    ]
    rows = [[l.get("serial_no"), f"[{l.get('item_code', '')}] {l.get('description', '')}", l.get("unit", ""),
             _fmt(l.get("prev_qty"), 3), _fmt(l.get("curr_qty"), 3), _fmt(l.get("cum_qty"), 3),
             _fmt(l.get("rate")), _fmt(l.get("amount"))] for l in bill.get("lines", [])]
    base = bill.get("bill_no", "client-bill").replace("/", "-")
    if format == "xlsx":
        payload = xlsx_workbook([{
            "name": "Client Bill", "title": f"CLIENT WORK EXECUTED BILL — {bill.get('bill_no', '')}", "meta": meta,
            "columns": ["S.No", "Description", "Unit", "Prev Qty", "Curr Qty", "Cum Qty", "Rate (₹)", "Amount (₹)"],
            "rows": rows, "money_cols": [6, 7], "qty_cols": [3, 4, 5], "col_widths": [6, 52, 8, 11, 11, 11, 12, 14],
        }])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf("CLIENT WORK EXECUTED BILL", bill.get("bill_no", ""), meta, [
        {"columns": ["S.No", "Description", "Unit", "Prev Qty", "Curr Qty", "Cum Qty", "Rate (₹)", "Amount (₹)"],
         "rows": rows, "totals": ["", "GROSS VALUE EXECUTED", "", "", "", "", "", bill.get("gross", 0)],
         "money_cols": {6, 7}, "aligns": ["C", "L", "C", "R", "R", "R", "R", "R"], "col_widths": [9, 70, 11, 15, 15, 15, 17, 22]},
        {"heading": "Recoveries & Escalation", "columns": ["Particulars", "Amount (₹)"],
         "rows": [["Price escalation claim", bill.get("escalation", 0)]],
         "totals": ["NET CLAIM", bill.get("net_payable", 0)], "money_cols": {1}, "aligns": ["L", "R"], "col_widths": [130, 50]},
    ], signatures=["Billing Engineer", "Project Manager", "Client Representative"])
    return _download(payload, base + ".pdf", "application/pdf")


@router.get("/reports/revision/{estimate_id}")
async def export_revision(estimate_id: str, format: str = "pdf", user: dict[str, Any] = Depends(require("report:export"))):
    """Revised BOQ comparison: previous vs revised qty/rate/amount with variation %."""
    from routers.estimates import compare_estimate

    cmp = await compare_estimate(estimate_id, user)
    new = await db.estimates.find_one({"id": estimate_id})
    meta = await _project_header(new["project_id"], user) + [
        ("Previous", f"{cmp['old']['estimate_no']} (v{cmp['old']['version']}) — {inr(cmp['old']['grand_total'])}"),
        ("Revised", f"{cmp['new']['estimate_no']} (v{cmp['new']['version']}) — {inr(cmp['new']['grand_total'])}"),
        ("Net variation", f"{inr(cmp['diff_total'])} ({_fmt(float(D(cmp['diff_total']) / D(cmp['old']['grand_total']) * 100) if cmp['old']['grand_total'] else 0, 2)}%)"),
    ]
    rows = []
    for n, r in enumerate(cmp["rows"], 1):
        var = float(D(r["diff_amount"]) / D(r["old_amount"]) * 100) if r["old_amount"] else (100.0 if r["new_amount"] else 0.0)
        rows.append([n, f"[{r['item_code']}] {r['description']}", r["unit"], _fmt(r["old_qty"], 3), _fmt(r["new_qty"], 3),
                     _fmt(money(D(r["new_qty"]) - D(r["old_qty"])), 3), _fmt(r["new_rate"]), _fmt(r["old_amount"]),
                     _fmt(r["new_amount"]), _fmt(r["diff_amount"]), f"{var:.2f}%", r["change"].title()])
    totals = ["", "TOTAL", "", "", "", "", "", _fmt(sum(D(r["old_amount"]) for r in cmp["rows"])),
              _fmt(sum(D(r["new_amount"]) for r in cmp["rows"])), _fmt(sum(D(r["diff_amount"]) for r in cmp["rows"])), "", ""]
    history = [[h.get("action", "").title(), h.get("by", ""), str(h.get("at", ""))[:16].replace("T", " "), h.get("note", "")]
               for h in new.get("history", [])]
    cols = ["S.No", "Description", "Unit", "Prev Qty", "Rev Qty", "Qty Diff", "Rate", "Prev Amt", "Rev Amt", "Amt Diff", "Var %", "Change"]
    base = f"{cmp['new']['estimate_no']}-revision-comparison".replace("/", "-")
    if format == "xlsx":
        payload = xlsx_workbook([
            {"name": "Revision BOQ", "title": "REVISED BOQ COMPARISON STATEMENT", "meta": meta, "columns": cols, "rows": rows,
             "totals": totals, "money_cols": [7, 8, 9, 10], "qty_cols": [4, 5, 6], "col_widths": [6, 48, 7, 11, 11, 11, 12, 14, 14, 14, 9, 10]},
            {"name": "History", "title": "REVISION HISTORY", "columns": ["Action", "By", "At", "Note"], "rows": history, "col_widths": [16, 24, 20, 40]},
        ])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf("REVISED BOQ COMPARISON STATEMENT", f"{cmp['old']['estimate_no']} → {cmp['new']['estimate_no']}", meta, [
        {"columns": cols, "rows": rows, "totals": totals, "money_cols": set(),
         "aligns": ["C", "L", "C", "R", "R", "R", "R", "R", "R", "R", "R", "C"],
         "col_widths": [8, 46, 9, 13, 13, 13, 14, 16, 16, 16, 10, 12]},
        {"heading": "Revision history", "columns": ["Action", "By", "At", "Note"], "rows": history, "money_cols": set(),
         "aligns": ["L", "L", "L", "L"], "col_widths": [30, 45, 35, 72]},
    ], signatures=["Prepared By (QS)", "Checked By (AE)", "Approved By (EE)"])
    return _download(payload, base + ".pdf", "application/pdf")


# ------------------------------------------------------------------ project cost & deviation

@router.get("/reports/project-cost/{project_id}")
async def export_project_cost(project_id: str, format: str = "xlsx", user: dict[str, Any] = Depends(require("report:export"))):
    project = await visible_project(project_id, user)
    fin = await project_financials(project)
    meta = await _project_header(project_id, user)
    rows = [
        ["Approved contract value", project.get("contract_value", 0)],
        ["Approved BOQ value", fin["boq_value"]],
        ["Work executed (approved MB)", fin["executed_value"]],
        ["Work certified (billed)", fin["certified_value"]],
        ["Contractor certified gross", fin["certified_gross"]],
        ["Payments released to contractor", fin["payments_out"]],
        ["Client certified", fin["client_certified"]],
        ["Receipts from client", fin["receipts_in"]],
        ["Site expenses (vouchers)", fin["expenses"]],
        ["Receivable from client", fin["receivable"]],
        ["Payable to contractor", fin["payable"]],
        ["Physical progress %", fin["physical_pct"]],
        ["Financial progress %", fin["financial_pct"]],
    ]
    base = project["code"].replace("/", "-") + "-cost-report"
    if format == "xlsx":
        payload = xlsx_workbook([{
            "name": "Cost Report", "title": "PROJECT COST REPORT", "meta": meta,
            "columns": ["Particulars", "Value (₹)"], "rows": rows, "money_cols": [1], "col_widths": [60, 22],
        }])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf("PROJECT COST REPORT", "Financial & physical rollup", meta, [
        {"columns": ["Particulars", "Value"], "rows": rows, "money_cols": {1}, "aligns": ["L", "R"], "col_widths": [120, 60]},
    ], signatures=["Accountant", "Project Manager"])
    return _download(payload, base + ".pdf", "application/pdf")


@router.get("/reports/deviation/{project_id}")
async def export_deviation(project_id: str, format: str = "xlsx", user: dict[str, Any] = Depends(require("report:export"))):
    project = await visible_project(project_id, user)
    boq = [b for b in await boq_items(project_id) if b.get("active", True)]
    approved = await approved_cum_by_boq(project_id)
    certified = await certified_cum_by_boq(project_id)
    meta = await _project_header(project_id, user)
    rows = []
    for b in boq:
        ex, ce = approved.get(b["id"], 0), certified.get(b["id"], 0)
        deviation = money(D(ex) - D(b.get("qty", 0)))
        pct = round(float(D(deviation) / D(b.get("qty", 1)) * 100), 1) if D(b.get("qty", 0)) > 0 else 0.0
        rows.append([b["serial_no"], f"[{b.get('item_code', '')}] {b['description'][:60]}", b["unit"],
                     _fmt(b.get("qty"), 3), _fmt(ex, 3), _fmt(ce, 3), _fmt(deviation, 3), pct])
    base = project["code"].replace("/", "-") + "-deviation-statement"
    if format == "xlsx":
        payload = xlsx_workbook([{
            "name": "Deviation", "title": "DEVIATION STATEMENT (ESTIMATED vs EXECUTED)", "meta": meta,
            "columns": ["S.No", "Description", "Unit", "BOQ Qty", "Executed Qty", "Certified Qty", "Deviation", "Deviation %"],
            "rows": rows, "money_cols": [], "qty_cols": [3, 4, 5, 6], "col_widths": [6, 50, 8, 11, 12, 12, 11, 11],
        }])
        return _download(payload, base + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    payload = await _pdf("DEVIATION STATEMENT", "Estimated vs executed vs certified quantities", meta, [
        {"columns": ["S.No", "Description", "Unit", "BOQ Qty", "Exec. Qty", "Cert. Qty", "Dev.", "Dev %"],
         "rows": rows, "money_cols": set(), "aligns": ["C", "L", "C", "R", "R", "R", "R", "R"],
         "col_widths": [9, 76, 12, 17, 17, 17, 17, 15]},
    ], signatures=["Junior Engineer", "Assistant Engineer", "Executive Engineer"])
    return _download(payload, base + ".pdf", "application/pdf")
