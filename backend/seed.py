"""Seed data for the construction ERP. Idempotent — deterministic ids (uuid5) keyed on
natural keys so re-running upserts instead of duplicating. Run: cd /app/backend && python seed.py

Creates: 14 role users, master SOR/DSR library, statutory tax config, 3 projects with
estimates → BOQ → MB sheets → RA bills → client bills → vouchers → registers → a sample
tender document with pending AI-match suggestions, and audit trail entries."""

import asyncio
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from lib.calc import (
    D,
    entry_qty,
    line_amount,
    money,
    net_payable,
    qty,
    statutory_deductions,
    sheet_total,
)
from lib.db import client, db, ensure_indexes
from lib.doc_extract import _xlsx_csv_items, classify, match_score
from lib.security import hash_password

NS = uuid.UUID("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
ORG = "BuildCorp Infra Projects Pvt. Ltd."
DEFAULT_PASSWORD = "Build@2026"

UPLOAD_DIR = Path(__file__).parent / "uploads"


def sid(*parts: str) -> str:
    return str(uuid.uuid5(NS, ":".join(parts)))


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def days_ago(n: int) -> datetime:
    return now() - timedelta(days=n)


def dstr(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d")


USERS = [
    ("Anita Deshmukh", "admin@buildcorp.in", "super_admin"),
    ("Rahul Verma", "orgadmin@buildcorp.in", "org_admin"),
    ("Deepak Nair", "pm@buildcorp.in", "project_manager"),
    ("S. R. Kulkarni", "ee@buildcorp.in", "executive_engineer"),
    ("Meera Joshi", "ae@buildcorp.in", "assistant_engineer"),
    ("Vikram Rathod", "je@buildcorp.in", "junior_engineer"),
    ("Sneha Iyer", "qs@buildcorp.in", "quantity_surveyor"),
    ("Arjun Mehta", "estimation@buildcorp.in", "estimation_engineer"),
    ("Pooja Salvi", "billing@buildcorp.in", "billing_engineer"),
    ("Nandini Rao", "accounts@buildcorp.in", "accountant"),
    ("Ramesh Sharma", "contractor@buildcorp.in", "contractor"),
    ("Kavita Menon", "client@buildcorp.in", "client_representative"),
    ("B. R. Shastri", "auditor@buildcorp.in", "auditor"),
    ("Sanjay Gupta", "viewer@buildcorp.in", "viewer"),
]

TAXES = [
    ("gst_works", "GST on works contract", 18.0, "estimate", "GST Act — works contract services"),
    ("tds_it", "TDS under Income Tax Act ( Sec 194C)", 2.0, "contractor_bill", "Income Tax Act"),
    ("gst_tds", "GST-TDS ( Sec 20, GST Act)", 2.0, "contractor_bill", "GST Act"),
    ("labour_cess", "Labour Welfare Cess", 1.0, "contractor_bill", "Building & Other Construction Workers Cess Act"),
    ("retention", "Retention Money", 5.0, "contractor_bill", "Agreement clause — 5% of gross"),
    ("security_deposit", "Security Deposit Recovery", 5.0, "contractor_bill", "Agreement clause"),
]

REFS = [
    ("2.8.1", "Earthwork in excavation by mechanical plant for foundations including dressing", "cum", 285.0, "DSR 2025", "Earthwork"),
    ("2.8.14", "Filling in plinth with approved excavated earth in 20 cm layers including compaction", "cum", 340.0, "DSR 2025", "Earthwork"),
    ("4.1.1", "Cement concrete 1:5:10 (1 cement : 5 sand : 10 graded stone aggregate) in foundation", "cum", 4650.0, "DSR 2025", "Concrete"),
    ("4.1.3", "PCC 1:2:4 levelling course for foundations with nominal mix M15", "cum", 5650.0, "DSR 2025", "Concrete"),
    ("5.4.1", "RCC for columns, beams, slabs (excl. steel & shuttering) M25 with PPC cement", "cum", 7850.0, "DSR 2025", "Concrete"),
    ("5.4.4", "RCC M30 for pier caps and bearing pedestals including curing", "cum", 8420.0, "MoRTH 2024", "Concrete"),
    ("5.12.2", "Supply, fabrication & placing reinforcement Fe500D TMT bars including binding wire", "MT", 78500.0, "DSR 2025", "Steel"),
    ("5.15.1", "Steel shuttering/formwork including staging, oiling and removal", "sqm", 640.0, "DSR 2025", "Formwork"),
    ("6.3.2", "Brick masonry in cement mortar 1:6 with wire-cut bricks in superstructure", "cum", 6950.0, "DSR 2025", "Masonry"),
    ("7.1.5", "12mm cement plaster 1:4 to wall surfaces internally, finished smooth", "sqm", 315.0, "DSR 2025", "Finishes"),
    ("7.1.7", "15mm cement plaster 1:4 to external surfaces with waterproofing compound", "sqm", 385.0, "DSR 2025", "Finishes"),
    ("9.2.3", "Vitrified tile flooring 600x600 over 20mm bedding incl. skirting", "sqm", 1250.0, "DSR 2025", "Flooring"),
    ("9.2.8", "Granite slab flooring 20mm thick polished, over bedding mortar", "sqm", 2350.0, "DSR 2025", "Flooring"),
    ("10.4.2", "Waterproofing treatment to terraces with 6mm polymer modified screed", "sqm", 1480.0, "DSR 2025", "Waterproofing"),
    ("11.1.2", "Painting with acrylic emulsion paint two coats over primer internally", "sqm", 95.0, "DSR 2025", "Finishes"),
    ("13.2.1", "Structural steel work welded built-up sections including primer", "MT", 92000.0, "DSR 2025", "Steel"),
    ("M-3.11", "Granular sub-base (GSB) compacted 200mm thick as per MoRTH Section 400", "cum", 1450.0, "MoRTH 2024", "Roadwork"),
    ("M-3.15", "Wet mix macadam (WMM) sub-base 250mm compacted including proct", "cum", 2150.0, "MoRTH 2024", "Roadwork"),
    ("M-3.18", "Dense bituminous macadam (DBM) 65mm compacted with VG-30 binder", "cum", 5850.0, "MoRTH 2024", "Roadwork"),
    ("M-3.21", "Bituminous concrete (BC) 40mm wearing course with polymer modified bitumen", "cum", 7850.0, "MoRTH 2024", "Roadwork"),
    ("M-9.4", "RCC box culvert M30 including shuttering & reinforcement composite rate", "cum", 11250.0, "MoRTH 2024", "Bridges"),
    ("M-27.2", "Expansion joint assembly for bridge deck including nosing & sealant", "rm", 9800.0, "MoRTH 2024", "Bridges"),
]

PROJECTS = [
    {
        "code": "P-2026-001", "name": "Commercial Tech Park Phase 2 — Bengaluru",
        "client": "Meridian Developers Ltd.", "contractor": "Sharma & Co. Constructions",
        "agreement_no": "AGR/2026/0117", "work_order_no": "WO/MDL/2026/44",
        "admin_approval_no": "AA/MDL/2026/09", "tech_sanction_no": "TS/MDL/2026/12",
        "location": "Whitefield, Bengaluru, Karnataka",
        "description": "Construction of twin 8-storey technology park blocks with basement parking, RCC framed structure, VTF flooring and full finishes.",
        "start_date": dstr(days_ago(120)), "completion_date": dstr(now() + timedelta(days=400)),
        "status": "active",
    },
    {
        "code": "P-2026-002", "name": "Metro Viaduct & Station Package 4 — Mumbai",
        "client": "MMRDA", "contractor": "Sharma & Co. Constructions",
        "agreement_no": "AGR/2026/0204", "work_order_no": "WO/MMRDA/P4/88",
        "admin_approval_no": "AA/MMRDA/P4/31", "tech_sanction_no": "TS/MMRDA/P4/52",
        "location": "Andheri–Goregaon Corridor, Mumbai",
        "description": "Elevated viaduct 3.2 km with station box, piers, pier caps and deck segments as per MoRTH/IRS specifications.",
        "start_date": dstr(days_ago(200)), "completion_date": dstr(now() + timedelta(days=550)),
        "status": "active",
    },
    {
        "code": "P-2026-003", "name": "NH-244 4-Laning & Flyover — NHAI",
        "client": "NHAI", "contractor": "Sharma & Co. Constructions",
        "agreement_no": "AGR/2025/0993", "work_order_no": "WO/NHAI/244/17",
        "admin_approval_no": "AA/NHAI/244/08", "tech_sanction_no": "TS/NHAI/244/22",
        "location": "Udhampur Section, J&K",
        "description": "Four-laning of 18 km NH-244 including major flyover, GSB/WMM/DBM/BC pavement and cross-drainage works.",
        "start_date": dstr(days_ago(420)), "completion_date": dstr(days_ago(30)),
        "status": "completed",
    },
]

SAMPLE_CSV = """Sl No,Item Description,Unit,Quantity,Rate,Remarks
1,Earthwork in excavation for foundation by mechanical plant including dressing,cum,980,275,Hard soil
2,PCC 1:2:4 levelling course M15 for foundations,cum,64,5600,Nominal mix
3,RCC M25 for columns beams and slabs excluding steel and shuttering,cum,410,7900,Grade M25 PPC
4,Reinforcement Fe500D TMT supply fabrication and placing,MT,44.5,78200,IS 1786
5,Brick masonry 230 thick in cement mortar 1:6,cum,510,6900,Wire cut
6,12mm cement plaster 1:4 internal smooth finish,sqm,2900,310,Two coats
"""


def user_row(name: str, email: str, role: str) -> dict:
    return {
        "id": sid("user", email), "name": name, "email": email, "role": role, "org": ORG,
        "phone": "", "active": True, "password_hash": hash_password(DEFAULT_PASSWORD),
        "created_at": days_ago(200),
    }


async def upsert(coll: str, key: dict, doc: dict) -> None:
    await db[coll].replace_one(key, dict(doc), upsert=True)


def est_item(serial, code, desc, unit, dims, direct_qty, rate, source="DSR 2025", doc_ref=""):
    l, b, h, n = dims
    calculated = entry_qty(l, b, h, n) if (l or b or h) else qty(direct_qty)
    return {
        "id": sid("est_item", code, str(serial)), "serial_no": serial, "department_item_code": code,
        "sor_ref": f"{source} {code}", "description": desc, "specification": f"As per {source} specification {code}",
        "unit": unit, "length": l, "breadth": b, "height_depth": h, "nos": n,
        "calculated_qty": calculated, "approved_rate": rate, "rate_source": "SOR",
        "amount": line_amount(calculated, rate), "remarks": "", "doc_ref": doc_ref, "rate_analysis_id": "",
    }


async def main() -> None:
    await ensure_indexes()
    force = "--force" in sys.argv
    if await db.users.count_documents({}) > 0 and not force:
        print("Seed skipped — users exist. Use --force to upsert over the current data.")
        return

    # 1 — users ----------------------------------------------------------------
    for name, email, role in USERS:
        await upsert("users", {"email": email}, user_row(name, email, role))
    users = {u["email"]: u for u in await db.users.find().to_list(100)}
    contractor_id = users["contractor@buildcorp.in"]["id"]
    client_rep_id = users["client@buildcorp.in"]["id"]

    # 2 — statutory config -----------------------------------------------------
    for key, label, pct, applies, source in TAXES:
        await upsert("tax_config", {"key": key}, {
            "id": sid("tax", key), "key": key, "label": label, "rate_pct": pct,
            "applies_to": applies, "effective_from": dstr(days_ago(365)), "source": source,
            "updated_by": users["admin@buildcorp.in"]["id"], "updated_by_name": users["admin@buildcorp.in"]["name"],
            "updated_at": days_ago(300),
        })

    # 3 — reference library ----------------------------------------------------
    for code, desc, unit, rate, source, category in REFS:
        await upsert("reference_items", {"item_code": code, "source": source}, {
            "id": sid("ref", source, code), "item_code": code, "description": desc,
            "specification": f"Specification {code} — {source}", "unit": unit, "base_rate": rate,
            "source": source, "category": category, "effective_from": "2025-04-01", "version": "1.0",
            "active": True, "rate_history": [{"rate": rate, "effective_from": "2025-04-01", "changed_by": "S. R. Kulkarni", "changed_at": days_ago(300).isoformat()}],
            "created_at": days_ago(300),
        })

    # 4 — projects ---------------------------------------------------------------
    for p in PROJECTS:
        doc = {**p, "id": sid("project", p["code"]), "client_user_id": client_rep_id,
               "contractor_user_id": contractor_id, "approved_cost": 0, "created_by": users["pm@buildcorp.in"]["id"],
               "created_at": days_ago(150)}
        await upsert("projects", {"code": p["code"]}, doc)

    projects = {p["code"]: p for p in await db.projects.find().to_list(50)}
    p1, p2, p3 = projects["P-2026-001"], projects["P-2026-002"], projects["P-2026-003"]

    # 5 — P1 detailed estimate (approved) → BOQ --------------------------------
    p1_items = [
        est_item(1, "2.8.1", "Earthwork in excavation for foundation by mechanical plant including dressing", "cum", (0, 0, 0, 0), 1450, 285, doc_ref="Verified: tender Sl.1"),
        est_item(2, "2.8.14", "Filling in plinth with approved excavated earth including compaction", "cum", (0, 0, 0, 0), 860, 340),
        est_item(3, "4.1.3", "PCC 1:2:4 levelling course M15 for foundations", "cum", (0, 0, 0, 0), 82, 5650),
        est_item(4, "5.4.1", "RCC M25 for columns, beams and slabs (excl. steel & shuttering)", "cum", (0, 0, 0, 0), 610, 7850),
        est_item(5, "5.12.2", "Reinforcement Fe500D TMT supply, fabrication & placing", "MT", (0, 0, 0, 0), 68.5, 78500),
        est_item(6, "5.15.1", "Steel shuttering/formwork including staging", "sqm", (0, 0, 0, 0), 2450, 640),
        est_item(7, "6.3.2", "Brick masonry 230mm in cement mortar 1:6", "cum", (0, 0, 0, 0), 720, 6950),
        est_item(8, "7.1.5", "12mm cement plaster 1:4 internal", "sqm", (0, 0, 0, 0), 3800, 315),
        est_item(9, "9.2.3", "Vitrified tile flooring 600x600 with skirting", "sqm", (0, 0, 0, 0), 2600, 1250),
        est_item(10, "10.4.2", "Waterproofing treatment to terraces", "sqm", (0, 0, 0, 0), 1150, 1480),
        est_item(11, "11.1.2", "Internal acrylic emulsion painting two coats", "sqm", (0, 0, 0, 0), 9800, 95),
        est_item(12, "13.2.1", "Structural steel work welded built-up sections", "MT", (0, 0, 0, 0), 24.5, 92000),
    ]
    subtotal = money(sum(D(i["amount"]) for i in p1_items))
    contingency = money(D(subtotal) * 3 / 100)
    est1 = {
        "id": sid("estimate", "P-2026-001", "EST-01"), "project_id": p1["id"],
        "estimate_no": "EST-P-2026-001-01", "type": "detailed", "title": "Detailed Estimate — Civil Works",
        "status": "approved", "version": 1, "parent_estimate_id": "", "items": p1_items,
        "subtotal": subtotal, "contingency_pct": 3, "contingency": contingency,
        "grand_total": money(D(subtotal) + D(contingency)),
        "submitted_by": users["qs@buildcorp.in"]["id"], "submitted_by_name": "Sneha Iyer",
        "verified_by": users["ae@buildcorp.in"]["id"], "verified_by_name": "Meera Joshi",
        "approved_by": users["ee@buildcorp.in"]["id"], "approved_by_name": "S. R. Kulkarni",
        "approved_at": days_ago(110), "rejection_note": "", "created_by": users["qs@buildcorp.in"]["id"],
        "created_at": days_ago(125),
        "history": [
            {"action": "created", "by": "Sneha Iyer", "at": days_ago(125).isoformat(), "note": ""},
            {"action": "submitted", "by": "Sneha Iyer", "at": days_ago(122).isoformat(), "note": ""},
            {"action": "verified", "by": "Meera Joshi", "at": days_ago(118).isoformat(), "note": ""},
            {"action": "approved", "by": "S. R. Kulkarni", "at": days_ago(110).isoformat(), "note": "Technically sanctioned"},
        ],
    }
    await upsert("estimates", {"estimate_no": est1["estimate_no"]}, est1)
    boq1 = []
    for n, item in enumerate(p1_items, 1):
        boq_doc = {
            "id": sid("boq", "P-2026-001", str(n)), "project_id": p1["id"], "estimate_id": est1["id"],
            "estimate_item_id": item["id"], "serial_no": n, "item_code": item["department_item_code"],
            "description": item["description"], "unit": item["unit"], "qty": item["calculated_qty"],
            "rate": item["approved_rate"], "amount": item["amount"], "rate_source": "SOR",
            "doc_ref": item["doc_ref"], "is_variation": False, "active": True, "synced_at": days_ago(110),
        }
        await upsert("boq_items", {"id": boq_doc["id"]}, boq_doc)
        boq1.append(boq_doc)
    contract1 = money(sum(D(b["amount"]) for b in boq1))
    await db.projects.update_one({"id": p1["id"]}, {"$set": {"contract_value": contract1, "approved_cost": money(D(contract1) * D("1.03"))}})

    # rate analyses for RCC and steel (applied as source references)
    for key, title, unit, comps, waste, oh, profit, tax in [
        ("ra_rcc", "Rate Analysis — RCC M25 for framed structure", "cum",
         [("material", "PPC Cement 350 kg/cum", "bags", 7.0, 415.0), ("material", "Coarse aggregate 20mm", "cum", 0.92, 1850.0),
          ("material", "Washed sand", "cum", 0.45, 2400.0), ("labour", "Mason + helpers gang", "day", 0.85, 2100.0),
          ("equipment", "Concrete mixer + needle vibrator hire", "day", 0.8, 3400.0), ("transport", "RMC transit mixer lead 8 km", "trip", 0.5, 4200.0)],
         2.0, 10.0, 10.0, 18.0),
        ("ra_steel", "Rate Analysis — Reinforcement Fe500D", "MT",
         [("material", "TMT Fe500D bars", "MT", 1.03, 71500.0), ("labour", "Bar bender + helper gang", "day", 6.0, 950.0),
          ("equipment", "Bar cutting & bending machine", "day", 1.0, 2600.0), ("lead_lift", "Transport to site lead 12 km", "MT", 1.0, 1450.0)],
         0.0, 8.0, 8.0, 18.0),
    ]:
        comp_dicts = [{"category": c, "description": dd, "unit": u, "qty": q, "rate": r, "amount": line_amount(q, r)} for c, dd, u, q, r in comps]
        ra = {
            "id": sid("ra", key), "project_id": p1["id"], "estimate_item_id": "", "boq_item_id": "",
            "title": title, "unit": unit, "components": comp_dicts, "wastage_pct": waste, "royalty": 0,
            "transport": 0, "loading_unloading": 0, "overhead_pct": oh, "profit_pct": profit,
            "tax_pct": tax, "cess_pct": 0, "status": "applied", "remarks": "Component rates as per DSR 2025 market schedule",
            "created_by": users["estimation@buildcorp.in"]["id"], "created_by_name": "Arjun Mehta",
            "created_at": days_ago(124),
        }
        material = money(sum(D(c["amount"]) for c in comp_dicts if c["category"] == "material"))
        labour = money(sum(D(c["amount"]) for c in comp_dicts if c["category"] == "labour"))
        equipment = money(sum(D(c["amount"]) for c in comp_dicts if c["category"] == "equipment"))
        other = money(sum(D(c["amount"]) for c in comp_dicts if c["category"] in ("transport", "lead_lift", "other")))
        cost = money(D(material) * (1 + D(waste) / 100) + D(labour) + D(equipment) + D(other))
        taxable = money(D(cost) * (1 + D(oh) / 100) + D(cost) * D(profit) / 100)
        ra.update({"subtotal_material": material, "subtotal_labour": labour, "subtotal_equipment": equipment,
                   "subtotal_other": other, "computed_rate": money(D(taxable) * (1 + D(tax) / 100))})
        await upsert("rate_analyses", {"id": ra["id"]}, ra)

    # 6 — measurement book -----------------------------------------------------
    def sheet(project, n, boq_item, book, date_days_ago, entries_raw, status, remarks=""):
        entries = []
        for i, (desc, l, b, h, nn) in enumerate(entries_raw, 1):
            e = {"id": sid("mb", project["code"], str(n), str(i)), "no": i, "description": desc,
                 "length": l, "breadth": b, "depth": h, "nos": nn,
                 "qty": entry_qty(l, b, h, nn) if (l or b or h) else qty(nn)}
            entries.append(e)
        current = sheet_total(entries)
        approved_before = {
            "P-2026-001": {"5.4.1": 180 + 145, "5.12.2": 24.5 + 12.3, "2.8.1": 1450, "6.3.2": 210},
        }
        doc = {
            "id": sid("sheet", project["code"], str(n)), "project_id": project["id"],
            "boq_item_id": boq_item["id"], "sheet_no": f"MB-{n:03d}", "mb_book_no": book,
            "date": dstr(days_ago(date_days_ago)), "entries": entries, "status": status,
            "remarks": remarks, "submitted_by": users["je@buildcorp.in"]["id"], "submitted_by_name": "Vikram Rathod",
            "verified_by": users["ae@buildcorp.in"]["id"] if status != "submitted" else "",
            "verified_by_name": "Meera Joshi" if status != "submitted" else "",
            "approved_by": users["ee@buildcorp.in"]["id"] if status == "approved" else "",
            "approved_by_name": "S. R. Kulkarni" if status == "approved" else "",
            "approved_at": days_ago(date_days_ago - 2) if status == "approved" else None,
            "rejection_note": "", "created_by": users["je@buildcorp.in"]["id"], "created_at": days_ago(date_days_ago),
            "history": [], "previous_qty": 0, "current_qty": current,
            "cumulative_qty": current, "balance_qty": qty(D(boq_item["qty"]) - D(current)),
        }
        return doc

    def boq_by_code(boq, code):
        return next(b for b in boq if b["item_code"] == code)

    sheets = [
        sheet(p1, 1, boq_by_code(boq1, "2.8.1"), "MB-1", 95, [("Footing excavation Block A grid A1–A14", 24.0, 1.5, 1.8, 14), ("Footing excavation Block B grid B1–B10", 22.0, 1.5, 1.8, 10), ("Random rubble probability correction", 0, 0, 0, 96.4)], "approved"),
        sheet(p1, 2, boq_by_code(boq1, "5.4.1"), "MB-1", 88, [("Columns cast up to 1st slab — 14 nos footings", 0.45, 0.45, 3.2, 14), ("Plinth beams PB1–PB4", 0.30, 0.55, 96.0, 1)], "approved"),
        sheet(p1, 3, boq_by_code(boq1, "5.12.2"), "MB-1", 86, [("Footings reinforcement — 14 nos", 0, 0, 0, 9.8), ("Plinth beam reinforcement", 0, 0, 0, 14.7)], "approved"),
        sheet(p1, 4, boq_by_code(boq1, "6.3.2"), "MB-1", 80, [("Brick masonry Ground floor Block A", 0, 0, 0, 138.0), ("Brick masonry Ground floor Block B", 0, 0, 0, 72.0)], "approved"),
        sheet(p1, 5, boq_by_code(boq1, "5.4.1"), "MB-2", 40, [("Columns 1st to 2nd slab Block A", 0.45, 0.45, 3.3, 14), ("Slab S1 120mm Block A", 8.4, 0.12, 46.0, 1), ("Beams 1st floor Block A", 0.30, 0.55, 88.0, 1)], "approved"),
        sheet(p1, 6, boq_by_code(boq1, "5.12.2"), "MB-2", 38, [("1st floor slab & beam reinforcement", 0, 0, 0, 12.3)], "approved"),
        sheet(p1, 7, boq_by_code(boq1, "5.4.1"), "MB-3", 6, [("Columns 2nd to 3rd slab Block A", 0.45, 0.45, 3.3, 14), ("Slab S2 125mm Block A", 8.4, 0.125, 46.0, 1)], "submitted", "Awaiting AE verification"),
    ]
    prev_map = {}
    for s in sheets:
        key_code = next(b["item_code"] for b in boq1 if b["id"] == s["boq_item_id"])
        s["previous_qty"] = prev_map.get(key_code, 0)
        s["cumulative_qty"] = qty(D(s["previous_qty"]) + D(s["current_qty"]))
        s["balance_qty"] = qty(D(boq_by_code(boq1, key_code)["qty"]) - D(s["cumulative_qty"]))
        prev_map[key_code] = s["cumulative_qty"]
        await upsert("measurement_sheets", {"id": s["id"]}, s)

    # P2: one draft sheet
    boq2 = []
    est2_items = [
        est_item(1, "M-3.11", "Granular sub-base (GSB) 200mm compacted", "cum", (0, 0, 0, 0), 18400, 1450),
        est_item(2, "M-3.15", "Wet mix macadam sub-base 250mm", "cum", (0, 0, 0, 0), 22800, 2150),
        est_item(3, "M-3.18", "Dense bituminous macadam 65mm", "cum", (0, 0, 0, 0), 11900, 5850),
        est_item(4, "M-3.21", "Bituminous concrete 40mm wearing course", "cum", (0, 0, 0, 0), 7400, 7850),
        est_item(5, "M-9.4", "RCC box culvert M30 composite", "cum", (0, 0, 0, 0), 1240, 11250),
        est_item(6, "M-27.2", "Expansion joint assembly bridge deck", "rm", (0, 0, 0, 0), 96, 9800),
    ]
    subtotal2 = money(sum(D(i["amount"]) for i in est2_items))
    est2 = {
        "id": sid("estimate", "P-2026-002", "EST-01"), "project_id": p2["id"],
        "estimate_no": "EST-P-2026-002-01", "type": "detailed", "title": "Detailed Estimate — Pavement & CD Works",
        "status": "approved", "version": 1, "parent_estimate_id": "", "items": est2_items,
        "subtotal": subtotal2, "contingency_pct": 3, "contingency": money(D(subtotal2) * D("0.03")),
        "grand_total": money(D(subtotal2) * D("1.03")),
        "submitted_by": users["qs@buildcorp.in"]["id"], "submitted_by_name": "Sneha Iyer",
        "verified_by": users["ae@buildcorp.in"]["id"], "verified_by_name": "Meera Joshi",
        "approved_by": users["ee@buildcorp.in"]["id"], "approved_by_name": "S. R. Kulkarni",
        "approved_at": days_ago(160), "rejection_note": "", "created_by": users["qs@buildcorp.in"]["id"],
        "created_at": days_ago(180), "history": [],
    }
    await upsert("estimates", {"estimate_no": est2["estimate_no"]}, est2)
    for n, item in enumerate(est2_items, 1):
        doc = {"id": sid("boq", "P-2026-002", str(n)), "project_id": p2["id"], "estimate_id": est2["id"],
               "estimate_item_id": item["id"], "serial_no": n, "item_code": item["department_item_code"],
               "description": item["description"], "unit": item["unit"], "qty": item["calculated_qty"],
               "rate": item["approved_rate"], "amount": item["amount"], "rate_source": "SOR", "doc_ref": "",
               "is_variation": False, "active": True, "synced_at": days_ago(160)}
        await upsert("boq_items", {"id": doc["id"]}, doc)
        boq2.append(doc)
    contract2 = money(sum(D(b["amount"]) for b in boq2))
    await db.projects.update_one({"id": p2["id"]}, {"$set": {"contract_value": contract2, "approved_cost": money(D(contract2) * D("1.03"))}})

    # P3: completed — approved estimate + full BOQ
    est3_items = [
        est_item(1, "M-3.11", "Granular sub-base (GSB) compacted 200mm", "cum", (0, 0, 0, 0), 39600, 1450),
        est_item(2, "M-3.18", "Dense bituminous macadam 65mm", "cum", (0, 0, 0, 0), 25400, 5850),
        est_item(3, "M-3.21", "Bituminous concrete 40mm", "cum", (0, 0, 0, 0), 15800, 7850),
        est_item(4, "M-9.4", "RCC box culverts M30 composite", "cum", (0, 0, 0, 0), 2860, 11250),
    ]
    subtotal3 = money(sum(D(i["amount"]) for i in est3_items))
    est3 = {
        "id": sid("estimate", "P-2026-003", "EST-01"), "project_id": p3["id"],
        "estimate_no": "EST-P-2026-003-01", "type": "detailed", "title": "Detailed Estimate — NH-244 Pavement",
        "status": "approved", "version": 1, "parent_estimate_id": "", "items": est3_items,
        "subtotal": subtotal3, "contingency_pct": 3, "contingency": money(D(subtotal3) * D("0.03")),
        "grand_total": money(D(subtotal3) * D("1.03")),
        "submitted_by": users["qs@buildcorp.in"]["id"], "submitted_by_name": "Sneha Iyer",
        "verified_by": users["ae@buildcorp.in"]["id"], "verified_by_name": "Meera Joshi",
        "approved_by": users["ee@buildcorp.in"]["id"], "approved_by_name": "S. R. Kulkarni",
        "approved_at": days_ago(400), "rejection_note": "", "created_by": users["qs@buildcorp.in"]["id"],
        "created_at": days_ago(410), "history": [],
    }
    await upsert("estimates", {"estimate_no": est3["estimate_no"]}, est3)
    boq3 = []
    for n, item in enumerate(est3_items, 1):
        doc = {"id": sid("boq", "P-2026-003", str(n)), "project_id": p3["id"], "estimate_id": est3["id"],
               "estimate_item_id": item["id"], "serial_no": n, "item_code": item["department_item_code"],
               "description": item["description"], "unit": item["unit"], "qty": item["calculated_qty"],
               "rate": item["approved_rate"], "amount": item["amount"], "rate_source": "SOR", "doc_ref": "",
               "is_variation": False, "active": True, "synced_at": days_ago(400)}
        await upsert("boq_items", {"id": doc["id"]}, doc)
        boq3.append(doc)
    contract3 = money(sum(D(b["amount"]) for b in boq3))
    await db.projects.update_one({"id": p3["id"]}, {"$set": {"contract_value": contract3, "approved_cost": money(D(contract3) * D("1.03"))}})

    # 7 — contractor RA bills ----------------------------------------------------
    rates = {t["key"]: t["rate_pct"] for t in await db.tax_config.find().to_list(20)}

    def bill_line(n, boq_item, prev, curr):
        return {"id": sid("bline", boq_item["item_code"], str(n)), "boq_item_id": boq_item["id"],
                "serial_no": n, "item_code": boq_item["item_code"], "description": boq_item["description"],
                "unit": boq_item["unit"], "prev_qty": qty(prev), "curr_qty": qty(curr),
                "cum_qty": qty(D(prev) + D(curr)), "approved_qty": boq_item["qty"], "rate": boq_item["rate"],
                "amount": line_amount(curr, boq_item["rate"]), "source": "boq"}

    ra1_lines = [
        bill_line(1, boq_by_code(boq1, "2.8.1"), 0, 1450),
        bill_line(2, boq_by_code(boq1, "5.4.1"), 0, 180),
        bill_line(3, boq_by_code(boq1, "5.12.2"), 0, 24.5),
        bill_line(4, boq_by_code(boq1, "6.3.2"), 0, 210),
    ]
    gross1 = money(sum(D(l["amount"]) for l in ra1_lines))
    ded1 = statutory_deductions(gross1, rates)
    ded1["total"] = ded1["total_deductions"]
    for k in ("retention", "tds_it", "gst_tds", "labour_cess"):
        ded1[f"{k}_pct"] = rates.get(k, 0)
    net1 = net_payable(gross1, ded1)
    ra1 = {
        "id": sid("cbill", "P-2026-001", "RA-01"), "project_id": p1["id"],
        "bill_no": "CB-P-2026-001-01", "bill_type": "RA", "ra_number": 1,
        "period_from": dstr(days_ago(96)), "period_to": dstr(days_ago(62)), "lines": ra1_lines,
        "gross": gross1, "deductions": {**ded1, "advance_recovery": 0, "others": []},
        "net_payable": net1, "prev_certified_amount": 0, "status": "paid",
        "notes": "First RA bill — mobilization period works",
        "submitted_by": users["billing@buildcorp.in"]["id"], "submitted_by_name": "Pooja Salvi",
        "checked_by": users["ae@buildcorp.in"]["id"], "checked_by_name": "Meera Joshi",
        "approved_by": users["ee@buildcorp.in"]["id"], "approved_by_name": "S. R. Kulkarni",
        "certified_by": users["ee@buildcorp.in"]["id"], "certified_by_name": "S. R. Kulkarni",
        "certified_at": days_ago(55), "paid_amount": net1,
        "payment_refs": [sid("voucher", "PCT", "0001")], "rejection_note": "",
        "created_by": users["billing@buildcorp.in"]["id"], "created_at": days_ago(64),
        "history": [
            {"action": "submitted", "by": "Pooja Salvi", "at": days_ago(64).isoformat(), "note": ""},
            {"action": "checked", "by": "Meera Joshi", "at": days_ago(60).isoformat(), "note": ""},
            {"action": "approved", "by": "S. R. Kulkarni", "at": days_ago(56).isoformat(), "note": ""},
            {"action": "certified", "by": "S. R. Kulkarni", "at": days_ago(55).isoformat(), "note": ""},
            {"action": "payment", "by": "Nandini Rao", "at": days_ago(50).isoformat(), "note": "Full payment released"},
        ],
    }
    await upsert("contractor_bills", {"bill_no": ra1["bill_no"]}, ra1)

    ra2_lines = [
        bill_line(1, boq_by_code(boq1, "5.4.1"), 180, 145),
        bill_line(2, boq_by_code(boq1, "5.12.2"), 24.5, 12.3),
        bill_line(3, boq_by_code(boq1, "7.1.5"), 0, 260),
    ]
    gross2 = money(sum(D(l["amount"]) for l in ra2_lines))
    ded2 = statutory_deductions(gross2, rates)
    for k in ("retention", "tds_it", "gst_tds", "labour_cess"):
        ded2[f"{k}_pct"] = rates.get(k, 0)
    ded2["advance_recovery"] = 300000.0
    ded2["total"] = money(D(ded2["total_deductions"]) + D(300000.0))
    ra2 = {
        "id": sid("cbill", "P-2026-001", "RA-02"), "project_id": p1["id"],
        "bill_no": "CB-P-2026-001-02", "bill_type": "RA", "ra_number": 2,
        "period_from": dstr(days_ago(62)), "period_to": dstr(days_ago(8)), "lines": ra2_lines,
        "gross": gross2, "deductions": {**ded2, "others": []},
        "net_payable": net_payable(gross2, {**ded2, "total_deductions": ded2["total"]}, ded2["advance_recovery"], []),
        "prev_certified_amount": gross1, "status": "submitted",
        "notes": "Includes advance recovery of ₹3,00,000 (1st of 8 instalments)",
        "submitted_by": users["billing@buildcorp.in"]["id"], "submitted_by_name": "Pooja Salvi",
        "checked_by": "", "checked_by_name": "", "approved_by": "", "approved_by_name": "",
        "certified_by": "", "certified_by_name": "", "certified_at": None, "paid_amount": 0,
        "payment_refs": [], "rejection_note": "", "created_by": users["billing@buildcorp.in"]["id"],
        "created_at": days_ago(9),
        "history": [{"action": "submitted", "by": "Pooja Salvi", "at": days_ago(9).isoformat(), "note": ""}],
    }
    await upsert("contractor_bills", {"bill_no": ra2["bill_no"]}, ra2)

    # 8 — client bill ------------------------------------------------------------
    client_lines = [
        {"id": sid("clline", l["item_code"]), "boq_item_id": l["boq_item_id"], "serial_no": l["serial_no"],
         "item_code": l["item_code"], "description": l["description"], "unit": l["unit"],
         "prev_qty": 0, "curr_qty": l["curr_qty"], "cum_qty": l["cum_qty"], "rate": l["rate"],
         "amount": l["amount"]} for l in ra1_lines
    ]
    client_gross = money(sum(D(l["amount"]) for l in client_lines))
    client1 = {
        "id": sid("clbill", "P-2026-001", "01"), "project_id": p1["id"],
        "bill_no": "CL-P-2026-001-01", "bill_type": "RA",
        "period_from": dstr(days_ago(96)), "period_to": dstr(days_ago(62)), "lines": client_lines,
        "gross": client_gross, "escalation": 0, "net_payable": client_gross, "prev_certified_amount": 0,
        "status": "approved", "notes": "Work executed statement — first account",
        "submitted_by": users["billing@buildcorp.in"]["id"], "submitted_by_name": "Pooja Salvi",
        "approved_by": users["client@buildcorp.in"]["id"], "approved_by_name": "Kavita Menon",
        "paid_amount": 2000000.0, "rejection_note": "", "created_by": users["billing@buildcorp.in"]["id"],
        "created_at": days_ago(58),
        "history": [
            {"action": "submitted", "by": "Pooja Salvi", "at": days_ago(58).isoformat(), "note": ""},
            {"action": "approved", "by": "Kavita Menon", "at": days_ago(48).isoformat(), "note": "Certified by client"},
        ],
    }
    await upsert("client_bills", {"bill_no": client1["bill_no"]}, client1)

    # 9 — vouchers ----------------------------------------------------------------
    vouchers = [
        ("RCT", "0001", "receipt", p1, "Meridian Developers Ltd.", "client", "liability", 2500000.0, "bank", dstr(days_ago(100)), "Mobilization advance received from client", ""),
        ("PCT", "0001", "payment", p1, "Sharma & Co. Constructions", "contractor", "liability", net1, "bank", dstr(days_ago(50)), f"Payment against {ra1['bill_no']}", ra1["id"]),
        ("PCT", "0002", "payment", p1, "Ultra Cement Traders", "supplier", "expense", 850000.0, "bank", dstr(days_ago(70)), "Cement supply — 2400 bags", ""),
        ("PCT", "0003", "payment", p1, "Kamadgiri Steel Pvt Ltd", "supplier", "expense", 2200000.0, "bank", dstr(days_ago(66)), "TMT Fe500D supply — 28 MT", ""),
        ("PCT", "0004", "payment", p1, "Site Establishment — wages", "other", "expense", 640000.0, "cash", dstr(days_ago(30)), "Weekly labour wage batch", ""),
        ("RCT", "0002", "receipt", p1, "Meridian Developers Ltd.", "client", "income", 2000000.0, "bank", dstr(days_ago(40)), "Part payment against CL-P-2026-001-01", client1["id"]),
        ("RCT", "0003", "receipt", p2, "MMRDA", "client", "liability", 5000000.0, "bank", dstr(days_ago(150)), "Mobilization advance — Package 4", ""),
        ("PCT", "0005", "payment", p2, "Bhagwati Equipment Rentals", "supplier", "expense", 1850000.0, "bank", dstr(days_ago(120)), "Crawler crane hire — 2 months", ""),
    ]
    for prefix, seq, vtype, project, party, ptype, head, amount, mode, date, narration, bill_ref in vouchers:
        doc = {
            "id": sid("voucher", prefix, seq), "voucher_no": f"{prefix}-{seq}", "voucher_type": vtype,
            "project_id": project["id"], "project_name": f"{project['code']} — {project['name']}",
            "date": date, "party": party, "party_type": ptype, "head": head, "amount": money(amount),
            "mode": mode, "narration": narration, "bill_ref": bill_ref,
            "created_by": users["accounts@buildcorp.in"]["id"], "created_by_name": "Nandini Rao",
            "created_at": days_ago(30),
        }
        await upsert("vouchers", {"voucher_no": doc["voucher_no"]}, doc)

    # 10 — registers ----------------------------------------------------------------
    def cols(*pairs):
        return [{"key": k, "label": l, "type": t} for k, l, t in pairs]

    registers = [
        ("P-2026-001", "material_inward", "Material Inward / Outward Register", cols(("material", "Material", "text"), ("challan_no", "Challan / Invoice No", "text"), ("vehicle_no", "Vehicle No", "text"), ("quantity_in", "Qty Received", "number"), ("quantity_out", "Qty Issued", "number"), ("balance", "Balance at Site", "number"), ("remarks", "Remarks", "text")), [
            ("2026-01-12", {"material": "PPC Cement (bags)", "challan_no": "UC/4471", "vehicle_no": "KA-01-F-2287", "quantity_in": 1200, "quantity_out": 940, "balance": 260, "remarks": "Ultra Cement"}),
            ("2026-01-20", {"material": "TMT Fe500D 12mm (MT)", "challan_no": "KS/1188", "vehicle_no": "KA-03-C-1140", "quantity_in": 14.7, "quantity_out": 12.3, "balance": 2.4, "remarks": "Kamadgiri Steel"}),
            ("2026-02-02", {"material": "20mm aggregates (cum)", "challan_no": "HC/912", "vehicle_no": "KA-41-M-8823", "quantity_in": 84, "quantity_out": 80, "balance": 4, "remarks": ""}),
        ]),
        ("P-2026-001", "cement", "Cement Consumption Register", cols(("received", "Cement Received (bags)", "number"), ("used_work", "Work / Structure", "text"), ("consumed", "Consumed (bags)", "number"), ("balance", "Balance (bags)", "number"), ("remarks", "Remarks", "text")), [
            ("2026-01-25", {"received": 1200, "used_work": "RCC M25 — 1st floor slab", "consumed": 540, "balance": 660, "remarks": "As per MB-2"}),
            ("2026-02-05", {"received": 0, "used_work": "Brick masonry mortar", "consumed": 118, "balance": 542, "remarks": ""}),
        ]),
        ("P-2026-001", "hindrance", "Hindrance Register", cols(("from_date", "Hindrance From", "date"), ("to_date", "Hindrance To", "date"), ("days", "Days Impacted", "number"), ("cause", "Cause", "text"), ("responsibility", "Responsibility", "text")), [
            ("2026-01-18", {"from_date": "2026-01-18", "to_date": "2026-01-23", "days": 6, "cause": "Unseasonal rain — slab pouring suspended", "responsibility": "Client / Force majeure"}),
        ]),
        ("P-2026-001", "labour", "Daily Labour Attendance Register", cols(("skilled", "Skilled", "number"), ("unskilled", "Unskilled", "number"), ("women", "Female Workers", "number"), ("work", "Work Executed", "text"), ("remarks", "Remarks", "text")), [
            ("2026-02-09", {"skilled": 18, "unskilled": 34, "women": 9, "work": "Slab shuttering Block A", "remarks": ""}),
            ("2026-02-10", {"skilled": 21, "unskilled": 38, "women": 11, "work": "Reinforcement — 2nd slab", "remarks": ""}),
        ]),
        ("P-2026-001", "machinery", "Machinery / Plant Register", cols(("machine", "Machine / Plant", "text"), ("hours", "Working Hours", "number"), ("idle_hours", "Idle Hours", "number"), ("diesel", "Diesel (L)", "number"), ("remarks", "Remarks", "text")), [
            ("2026-02-09", {"machine": "JCB 3DX Backhoe", "hours": 7.5, "idle_hours": 0.5, "diesel": 42, "remarks": "Excavation Block B"}),
        ]),
        ("P-2026-002", "progress", "Work Progress Register", cols(("activity", "Activity", "text"), ("planned", "Planned %", "number"), ("achieved", "Achieved %", "number"), ("remarks", "Remarks", "text")), [
            ("2026-01-31", {"activity": "GSB laying km 0–3.2", "planned": 45, "achieved": 41, "remarks": "Behind by plant availability"}),
        ]),
    ]
    for pcode, rtype, name, columns, entries in registers:
        project = projects[pcode]
        doc = {
            "id": sid("register", pcode, rtype), "project_id": project["id"],
            "project_name": f"{project['code']} — {project['name']}", "type": rtype, "name": name,
            "columns": columns,
            "entries": [
                {"id": sid("regentry", pcode, rtype, str(i)), "date": d, "values": v,
                 "created_by": "Vikram Rathod", "created_at": days_ago(10)}
                for i, (d, v) in enumerate(entries, 1)
            ],
            "created_by": users["je@buildcorp.in"]["id"], "created_at": days_ago(60),
        }
        await upsert("registers", {"id": doc["id"]}, doc)

    # 11 — sample tender document with pending AI-match suggestions -----------------
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    sample_path = UPLOAD_DIR / "sample_tender_boq.csv"
    sample_path.write_text(SAMPLE_CSV, encoding="utf-8")

    doc_rec = {
        "id": sid("document", "sample-tender"), "project_id": p1["id"],
        "project_name": f"{p1['code']} — {p1['name']}", "title": "Tender BOQ — School Block (Sample)",
        "filename": "sample_tender_boq.csv", "stored_name": "sample_tender_boq.csv",
        "mime": "text/csv", "ext": ".csv", "size": len(SAMPLE_CSV), "doc_type": "tender",
        "status": "extracted", "extractor": "spreadsheet-parser", "items_count": 0,
        "matched_count": 0, "verified_count": 0, "extracted_text": SAMPLE_CSV[:800], "has_file": True,
        "error": "", "uploaded_by": users["qs@buildcorp.in"]["id"], "uploaded_by_name": "Sneha Iyer",
        "created_at": days_ago(3),
    }
    await upsert("documents", {"id": doc_rec["id"]}, doc_rec)

    parsed = _xlsx_csv_items(str(sample_path), ".csv")
    refs = await db.reference_items.find({"active": True}).to_list(2000)
    matched = 0
    for i, raw in enumerate(parsed, 1):
        item_id = sid("docitem", "sample-tender", str(i))
        await upsert("document_items", {"id": item_id}, {
            "id": item_id, "document_id": doc_rec["id"], "serial_no": i,
            "item_code": str(raw.get("item_code") or ""), "description": raw.get("description") or "",
            "unit": raw.get("unit") or "", "quantity": raw.get("quantity"), "rate": raw.get("rate"), "page_hint": "",
        })
        best, best_score = None, 0.0
        for ref in refs:
            score = match_score(raw, ref)
            if score > best_score:
                best, best_score = ref, score
        kind = classify(best_score)
        if kind != "unmatched":
            matched += 1
        await upsert("match_suggestions", {"id": sid("match", "sample-tender", str(i))}, {
            "id": sid("match", "sample-tender", str(i)), "document_id": doc_rec["id"], "doc_item_id": item_id,
            "doc_description": raw.get("description") or "", "doc_item_code": str(raw.get("item_code") or ""),
            "reference_item_id": best["id"] if best else "", "reference_code": best["item_code"] if best else "",
            "reference_description": best["description"] if best else "", "reference_unit": best["unit"] if best else "",
            "reference_rate": best["base_rate"] if best else None, "score": best_score, "kind": kind,
            "status": "pending", "reject_reason": "", "verified_by": "", "verified_by_name": "",
            "verified_at": None, "created_at": days_ago(3),
        })
    await db.documents.update_one({"id": doc_rec["id"]}, {"$set": {"items_count": len(parsed), "matched_count": matched}})

    # 12 — audit trail ------------------------------------------------------------
    audit = [
        (days_ago(125), "Sneha Iyer", "create", "estimate", est1["id"], p1["id"], "Created EST-P-2026-001-01 (Detailed Estimate — Civil Works)"),
        (days_ago(110), "S. R. Kulkarni", "approve", "estimate", est1["id"], p1["id"], "Approved EST-P-2026-001-01 — BOQ synced (12 items)"),
        (days_ago(88), "Vikram Rathod", "submit", "mb_sheet", sid("sheet", "P-2026-001", "2"), p1["id"], "Submitted MB-002 for RCC M25"),
        (days_ago(55), "S. R. Kulkarni", "certify", "contractor_bill", ra1["id"], p1["id"], f"Certified {ra1['bill_no']} for payment — net ₹{net1:,.2f}"),
        (days_ago(50), "Nandini Rao", "payment", "voucher", sid("voucher", "PCT", "0001"), p1["id"], "Payment voucher PCT-0001 recorded against RA bill"),
        (days_ago(9), "Pooja Salvi", "submit", "contractor_bill", ra2["id"], p1["id"], f"Submitted {ra2['bill_no']} for check"),
        (days_ago(3), "Sneha Iyer", "upload", "document", doc_rec["id"], p1["id"], "Uploaded Tender BOQ — School Block (Sample) and ran AI extraction"),
    ]
    if await db.audit_logs.count_documents({}) == 0:
        for ts, uname, action, entity, entity_id, project_id, summary in audit:
            await db.audit_logs.insert_one({
                "id": str(uuid.uuid4()), "ts": ts, "user_id": "",
                "user_name": uname, "action": action, "entity": entity, "entity_id": entity_id,
                "project_id": project_id, "summary": summary,
            })

    print("Seed complete:")
    print(f"  users={await db.users.count_documents({})} references={await db.reference_items.count_documents({})} projects={await db.projects.count_documents({})}")
    print(f"  estimates={await db.estimates.count_documents({})} boq={await db.boq_items.count_documents({})} sheets={await db.measurement_sheets.count_documents({})}")
    print(f"  contractor_bills={await db.contractor_bills.count_documents({})} client_bills={await db.client_bills.count_documents({})} vouchers={await db.vouchers.count_documents({})}")
    print(f"  registers={await db.registers.count_documents({})} documents={await db.documents.count_documents({})} matches={await db.match_suggestions.count_documents({})}")
    print(f"  audit_logs={await db.audit_logs.count_documents({})}")


if __name__ == "__main__":
    asyncio.run(main())
