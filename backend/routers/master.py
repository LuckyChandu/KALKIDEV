"""Centralised master data: departments, materials, account heads, clients, vendors,
employees, subcontractors — one collection keyed by `type`, searchable for dropdowns."""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.authz import require
from lib.db import db
from models.erp import MasterRecord, MasterRecordCreate, MasterRecordPatch, clean

router = APIRouter()

MASTER_TYPES = ["department", "material", "account_head", "client", "vendor", "employee", "subcontractor"]


@router.get("/master", response_model=list[MasterRecord])
async def list_master(type: str = "", search: str = "", active_only: bool = False,
                      user: dict[str, Any] = Depends(require("project:read"))):
    query: dict[str, Any] = {}
    if type:
        query["type"] = type
    if active_only:
        query["active"] = True
    if search.strip():
        rx = {"$regex": search.strip(), "$options": "i"}
        query["$or"] = [{"name": rx}, {"code": rx}, {"category": rx}]
    rows = await db.master_data.find(query).sort("name", 1).to_list(1000)
    return [clean(r) for r in rows]


@router.post("/master", response_model=MasterRecord)
async def create_master(body: MasterRecordCreate, user: dict[str, Any] = Depends(require("config:manage"))):
    if body.type not in MASTER_TYPES:
        raise HTTPException(status_code=422, detail="Unknown master type")
    if not body.name.strip():
        raise HTTPException(status_code=422, detail="Name is required")
    if await db.master_data.find_one({"type": body.type, "name": {"$regex": f"^{body.name.strip()}$", "$options": "i"}}):
        raise HTTPException(status_code=409, detail="A record with this name already exists")
    doc = {**body.model_dump(), "name": body.name.strip(), "id": str(uuid.uuid4()), "active": True,
           "created_by_name": user["name"], "created_at": datetime.now().replace(tzinfo=None)}
    await db.master_data.insert_one(dict(doc))
    await db.audit_logs.insert_one({"id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
                                    "user_name": user["name"], "action": "create", "entity": f"master:{body.type}",
                                    "entity_id": doc["id"], "project_id": "", "summary": f"Added {body.type} '{doc['name']}'"})
    return clean(doc)


@router.patch("/master/{record_id}", response_model=MasterRecord)
async def patch_master(record_id: str, body: MasterRecordPatch, user: dict[str, Any] = Depends(require("config:manage"))):
    rec = await db.master_data.find_one({"id": record_id})
    if not rec:
        raise HTTPException(status_code=404, detail="Record not found")
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if updates:
        await db.master_data.update_one({"id": record_id}, {"$set": updates})
        await db.audit_logs.insert_one({"id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
                                        "user_name": user["name"], "action": "update", "entity": f"master:{rec['type']}",
                                        "entity_id": record_id, "project_id": "", "summary": f"Updated {rec['type']} '{rec['name']}': {', '.join(updates)}"})
    return clean(await db.master_data.find_one({"id": record_id}))
