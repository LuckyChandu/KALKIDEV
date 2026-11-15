"""Idempotent data migration v3: SOR document fields on reference items + master data seed.
Run: cd /app/backend && python migrate_v3.py — never deletes anything."""

import asyncio
import uuid
from datetime import datetime

from lib.db import db

DEPARTMENTS = ["Building", "Road", "Water Supply", "Sewerage", "Electrical", "Bridge", "Irrigation", "Mechanical"]
SOR_META = {
    "DSR 2025": {"authority": "CPWD", "year": "2025", "department": "Building"},
    "MoRTH 2024": {"authority": "MoRTH", "year": "2024", "department": "Road"},
}
SAMPLE_MASTER = [
    ("material", "MAT-001", "PPC Cement (50 kg bag)", "Cement"), ("material", "MAT-002", "TMT Fe500D bars", "Steel"),
    ("material", "MAT-003", "20mm coarse aggregate", "Aggregates"), ("account_head", "AH-4101", "Site Wages", "Expense"),
    ("account_head", "AH-3101", "Contract Receipts", "Income"), ("client", "CL-001", "Meridian Developers Ltd.", "Private"),
    ("client", "CL-002", "MMRDA", "Government"), ("client", "CL-003", "NHAI", "Government"),
    ("vendor", "VN-001", "Ultra Cement Traders", "Cement"), ("vendor", "VN-002", "Kamadgiri Steel Pvt Ltd", "Steel"),
    ("employee", "EMP-001", "Vikram Rathod", "Junior Engineer"), ("employee", "EMP-002", "Meera Joshi", "Assistant Engineer"),
    ("subcontractor", "SC-001", "Sharma & Co. Constructions", "Civil"), ("subcontractor", "SC-002", "Volt Electricals", "Electrical"),
]


async def main() -> None:
    for source, meta in SOR_META.items():
        async for ref in db.reference_items.find({"source": source}):
            chapter = ref["item_code"].split(".")[0].replace("M-", "")
            await db.reference_items.update_one({"id": ref["id"]}, {"$set": {
                "department": ref.get("department") or meta["department"], "authority": ref.get("authority") or meta["authority"],
                "year": ref.get("year") or meta["year"], "chapter": ref.get("chapter") or f"Ch. {chapter}"}})
    await db.reference_items.update_many({"source": "MoRTH 2024", "category": "Bridges"}, {"$set": {"department": "Bridge"}})
    rows = [("department", f"DEP-{i + 1:02d}", d, "Engineering") for i, d in enumerate(DEPARTMENTS)] + SAMPLE_MASTER
    for t, code, name, cat in rows:
        await db.master_data.update_one({"type": t, "name": name}, {"$setOnInsert": {
            "id": str(uuid.uuid4()), "type": t, "code": code, "name": name, "category": cat, "contact": "", "details": "",
            "active": True, "created_by_name": "System", "created_at": datetime.now().replace(tzinfo=None)}}, upsert=True)
    await db.projects.update_one({"code": "P-2026-001"}, {"$set": {"department": "Building"}})
    await db.projects.update_one({"code": "P-2026-002"}, {"$set": {"department": "Bridge"}})
    await db.projects.update_one({"code": "P-2026-003"}, {"$set": {"department": "Road"}})
    print("migrate_v3 ok:", await db.master_data.count_documents({}), "master records")


if __name__ == "__main__":
    asyncio.run(main())
