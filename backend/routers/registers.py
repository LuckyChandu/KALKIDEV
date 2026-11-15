"""Configurable construction registers. Templates provide CPWD-style column sets; users
can also define custom registers with their own columns. Entries are structured rows."""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.authz import require, visible_project
from lib.db import db
from models.erp import Register, RegisterCreate, RegisterEntryCreate, clean

router = APIRouter()

REGISTER_TEMPLATES: dict[str, dict[str, Any]] = {
    "material_inward": {"name": "Material Inward / Outward Register", "columns": [
        {"key": "material", "label": "Material", "type": "text"},
        {"key": "challan_no", "label": "Challan / Invoice No", "type": "text"},
        {"key": "vehicle_no", "label": "Vehicle No", "type": "text"},
        {"key": "quantity_in", "label": "Qty Received", "type": "number"},
        {"key": "quantity_out", "label": "Qty Issued", "type": "number"},
        {"key": "balance", "label": "Balance at Site", "type": "number"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
    "cement": {"name": "Cement Consumption Register", "columns": [
        {"key": "received", "label": "Cement Received (bags)", "type": "number"},
        {"key": "used_work", "label": "Work / Structure", "type": "text"},
        {"key": "consumed", "label": "Consumed (bags)", "type": "number"},
        {"key": "balance", "label": "Balance (bags)", "type": "number"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
    "steel": {"name": "Steel Bar Bending Schedule Register", "columns": [
        {"key": "dia", "label": "Bar Dia (mm)", "type": "text"},
        {"key": "member", "label": "Member / Location", "type": "text"},
        {"key": "length", "label": "Total Length (m)", "type": "number"},
        {"key": "weight", "label": "Weight (MT)", "type": "number"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
    "hindrance": {"name": "Hindrance Register", "columns": [
        {"key": "from_date", "label": "Hindrance From", "type": "date"},
        {"key": "to_date", "label": "Hindrance To", "type": "date"},
        {"key": "days", "label": "Days Impacted", "type": "number"},
        {"key": "cause", "label": "Cause", "type": "text"},
        {"key": "responsibility", "label": "Responsibility", "type": "text"}]},
    "labour": {"name": "Daily Labour Attendance Register", "columns": [
        {"key": "skilled", "label": "Skilled", "type": "number"},
        {"key": "unskilled", "label": "Unskilled", "type": "number"},
        {"key": "women", "label": "Female Workers", "type": "number"},
        {"key": "work", "label": "Work Executed", "type": "text"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
    "machinery": {"name": "Machinery / Plant Register", "columns": [
        {"key": "machine", "label": "Machine / Plant", "type": "text"},
        {"key": "hours", "label": "Working Hours", "type": "number"},
        {"key": "idle_hours", "label": "Idle Hours", "type": "number"},
        {"key": "diesel", "label": "Diesel (L)", "type": "number"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
    "site_order_book": {"name": "Site Order Book", "columns": [
        {"key": "order_no", "label": "Order No", "type": "text"},
        {"key": "instruction", "label": "Instruction", "type": "text"},
        {"key": "issued_by", "label": "Issued By", "type": "text"},
        {"key": "complied", "label": "Compliance Status", "type": "text"}]},
    "inspection": {"name": "Site Inspection Register", "columns": [
        {"key": "inspected_by", "label": "Inspected By", "type": "text"},
        {"key": "observations", "label": "Observations", "type": "text"},
        {"key": "instructions", "label": "Instructions", "type": "text"},
        {"key": "compliance_date", "label": "Compliance Due", "type": "date"}]},
    "quality": {"name": "Quality Control Register", "columns": [
        {"key": "test", "label": "Test", "type": "text"},
        {"key": "location", "label": "Location / Cast Member", "type": "text"},
        {"key": "result", "label": "Result", "type": "text"},
        {"key": "accepted", "label": "Accepted (Y/N)", "type": "text"}]},
    "test": {"name": "Test Register (Cube / Field)", "columns": [
        {"key": "sample_id", "label": "Sample ID", "type": "text"},
        {"key": "age_days", "label": "Age (days)", "type": "number"},
        {"key": "load", "label": "Load (kN)", "type": "number"},
        {"key": "strength", "label": "Strength (N/mm²)", "type": "number"}]},
    "progress": {"name": "Work Progress Register", "columns": [
        {"key": "activity", "label": "Activity", "type": "text"},
        {"key": "planned", "label": "Planned %", "type": "number"},
        {"key": "achieved", "label": "Achieved %", "type": "number"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
    "defect_liability": {"name": "Defect Liability Register", "columns": [
        {"key": "defect", "label": "Defect Reported", "type": "text"},
        {"key": "location", "label": "Location", "type": "text"},
        {"key": "rectified_on", "label": "Rectified On", "type": "date"},
        {"key": "status", "label": "Status", "type": "text"}]},
    "security_deposit": {"name": "Security Deposit Register", "columns": [
        {"key": "source", "label": "Source (Bill / Cash)", "type": "text"},
        {"key": "amount", "label": "Amount", "type": "number"},
        {"key": "cumulative", "label": "Cumulative", "type": "number"},
        {"key": "released", "label": "Released", "type": "text"}]},
    "agreement": {"name": "Agreement Register", "columns": [
        {"key": "agreement_no", "label": "Agreement No", "type": "text"},
        {"key": "value", "label": "Agreement Value", "type": "number"},
        {"key": "signed_on", "label": "Signed On", "type": "date"},
        {"key": "conditions", "label": "Special Conditions", "type": "text"}]},
    "contractor_performance": {"name": "Contractor Performance Register", "columns": [
        {"key": "period", "label": "Review Period", "type": "text"},
        {"key": "quality_score", "label": "Quality (1-10)", "type": "number"},
        {"key": "progress_score", "label": "Progress (1-10)", "type": "number"},
        {"key": "remarks", "label": "Remarks", "type": "text"}]},
}


@router.get("/registers/templates")
async def list_templates(user: dict[str, Any] = Depends(require("register:read"))):
    return [{"type": k, "name": v["name"], "columns": v["columns"]} for k, v in REGISTER_TEMPLATES.items()]


@router.get("/registers")
async def list_registers(project_id: str = "", type_: str = "",
                         user: dict[str, Any] = Depends(require("register:read"))):
    query: dict[str, Any] = {}
    if project_id:
        await visible_project(project_id, user)
        query["project_id"] = project_id
    if type_:
        query["type"] = type_
    rows = await db.registers.find(query).sort("created_at", -1).to_list(300)
    return [clean(r) for r in rows]


@router.post("/registers", response_model=Register)
async def create_register(body: RegisterCreate, user: dict[str, Any] = Depends(require("register:write"))):
    await visible_project(body.project_id, user)
    template = REGISTER_TEMPLATES.get(body.type)
    columns = [c.model_dump() for c in body.columns] if body.columns else (template["columns"] if template else [])
    if not columns:
        raise HTTPException(status_code=422, detail="A register needs columns — pick a template or define custom columns")
    project = await db.projects.find_one({"id": body.project_id}, {"name": 1, "code": 1})
    doc = {
        "id": str(uuid.uuid4()), "project_id": body.project_id,
        "project_name": f"{project['code']} — {project['name']}" if project else "",
        "type": body.type, "name": body.name or (template["name"] if template else "Custom Register"),
        "columns": columns, "entries": [], "created_by": user["id"],
        "created_at": datetime.now().replace(tzinfo=None),
    }
    await db.registers.insert_one(dict(doc))
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "create", "entity": "register", "entity_id": doc["id"],
        "project_id": body.project_id, "summary": f"Created register '{doc['name']}'",
    })
    return clean(doc)


@router.post("/registers/{register_id}/entries")
async def add_entry(register_id: str, body: RegisterEntryCreate,
                    user: dict[str, Any] = Depends(require("register:write"))):
    reg = await db.registers.find_one({"id": register_id})
    if not reg:
        raise HTTPException(status_code=404, detail="Register not found")
    await visible_project(reg["project_id"], user)
    valid_keys = {c["key"] for c in reg["columns"]}
    values = {k: v for k, v in (body.values or {}).items() if k in valid_keys}
    entry = {
        "id": str(uuid.uuid4()), "date": body.date or datetime.now().strftime("%Y-%m-%d"),
        "values": values, "created_by": user["name"], "created_at": datetime.now().replace(tzinfo=None),
    }
    reg["entries"] = reg.get("entries", []) + [entry]
    await db.registers.replace_one({"id": register_id}, reg)
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "update", "entity": "register", "entity_id": register_id,
        "project_id": reg["project_id"], "summary": f"Added entry to register '{reg['name']}'",
    })
    return clean(reg)


@router.patch("/registers/{register_id}/entries/{entry_id}")
async def patch_entry(register_id: str, entry_id: str, body: RegisterEntryCreate,
                      user: dict[str, Any] = Depends(require("register:write"))):
    reg = await db.registers.find_one({"id": register_id})
    if not reg:
        raise HTTPException(status_code=404, detail="Register not found")
    await visible_project(reg["project_id"], user)
    valid_keys = {c["key"] for c in reg["columns"]}
    values = {k: v for k, v in (body.values or {}).items() if k in valid_keys}
    for entry in reg.get("entries", []):
        if entry["id"] == entry_id:
            entry["values"] = values
            if body.date:
                entry["date"] = body.date
    await db.registers.replace_one({"id": register_id}, reg)
    return clean(reg)
