"""Idempotent v4 enrichment: user departments/designations, sample WBS tasks, a GST purchase
invoice with stock receipt. Never deletes data."""
import asyncio, uuid
from datetime import date, datetime, timedelta
from lib.db import db

PEOPLE = {
    "pm@buildcorp.in": ("Building", "Project Manager"), "ee@buildcorp.in": ("Building", "Executive Engineer"),
    "ae@buildcorp.in": ("Road", "Assistant Engineer"), "je@buildcorp.in": ("Road", "Junior Engineer"),
    "qs@buildcorp.in": ("Building", "Quantity Surveyor"), "estimation@buildcorp.in": ("Building", "Estimation Engineer"),
    "billing@buildcorp.in": ("Building", "Billing Engineer"), "accounts@buildcorp.in": ("Finance", "Accountant"),
    "auditor@buildcorp.in": ("Audit", "Auditor"),
}

async def main():
    for email, (dept, desig) in PEOPLE.items():
        await db.users.update_one({"email": email, "designation": {"$in": [None, ""]}}, {"$set": {"department": dept, "designation": desig}})
    project = await db.projects.find_one({}, sort=[("created_at", 1)])
    je = await db.users.find_one({"email": "je@buildcorp.in"}); ae = await db.users.find_one({"email": "ae@buildcorp.in"})
    now = datetime.now().replace(tzinfo=None); today = date.today()
    if project and not await db.wbs_tasks.find_one({"project_id": project["id"]}):
        specs = [("1", "", "Site mobilisation", None, -20, -10, "done", 100, "high"),
                 ("1.1", "1", "Site clearance & levelling", je, -18, -12, "done", 100, "medium"),
                 ("2", "", "Foundation works", ae, -10, -2, "in_progress", 60, "critical"),
                 ("2.1", "2", "Excavation for footings", je, -9, 5, "in_progress", 40, "high"),
                 ("3", "", "Superstructure RCC", ae, 0, 30, "todo", 0, "medium")]
        ids = {}
        for code, parent, title, who, s, d, st, pr, prio in specs:
            tid = str(uuid.uuid4()); ids[code] = tid
            await db.wbs_tasks.insert_one({"id": tid, "project_id": project["id"], "wbs_code": code, "level": code.count(".") + 1,
                "parent_id": ids.get(parent, ""), "title": title, "description": "", "assignee_id": who["id"] if who else "",
                "assignee_name": who["name"] if who else "", "start_date": (today + timedelta(s)).isoformat(),
                "due_date": (today + timedelta(d)).isoformat(), "priority": prio, "status": st, "progress": pr,
                "boq_item_id": "", "boq_label": "", "created_by": "", "created_by_name": "Seed", "created_at": now,
                "updated_at": now, "history": [{"ts": now, "by": "Seed", "change": "Task created"}]})
    cement = await db.master_data.find_one({"type": "material", "code": "MAT-001"})
    if project and cement and not await db.gst_invoices.find_one({"invoice_no": "UC/2026/118"}):
        d = today.isoformat()
        line = {"description": "PPC Cement 50kg", "hsn": "2523", "material_id": cement["id"], "qty": 500.0, "unit": "bag",
                "rate": 380.0, "gst_rate": 28.0, "taxable": 190000.0, "tax": 53200.0}
        await db.gst_invoices.insert_one({"id": str(uuid.uuid4()), "invoice_type": "purchase", "project_id": project["id"],
            "project_name": f"{project['code']} — {project['name']}", "invoice_no": "UC/2026/118", "date": d, "month": d[:7],
            "party": "UltraBuild Cement Dealers", "party_gstin": "27AABCU9603R1ZM", "interstate": False, "lines": [line],
            "taxable": 190000.0, "cgst": 26600.0, "sgst": 26600.0, "igst": 0.0, "total_tax": 53200.0, "total": 243200.0,
            "created_by_name": "Seed", "created_at": now})
        await db.stock_moves.insert_one({"id": str(uuid.uuid4()), "project_id": project["id"], "material_id": cement["id"],
            "material_name": cement["name"], "unit": "bag", "move_type": "in", "qty": 500.0, "rate": 380.0, "value": 190000.0,
            "date": d, "ref": "PUR UC/2026/118", "remarks": "Received from UltraBuild Cement Dealers", "created_by_name": "Seed", "created_at": now})
    print("migrate_v4 ok", await db.wbs_tasks.count_documents({}), "tasks")

asyncio.run(main())
