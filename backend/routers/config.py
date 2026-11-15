"""Statutory configuration — version-controlled tax/deduction percentages with effective
dates and source references. Never hardcoded anywhere else."""

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.authz import require
from lib.db import db
from models.erp import TaxConfig, TaxConfigPatch, clean

router = APIRouter()


@router.get("/config/tax", response_model=list[TaxConfig])
async def list_tax(user: dict[str, Any] = Depends(require("config:manage"))):
    rows = await db.tax_config.find().sort("key", 1).to_list(100)
    return [clean(r) for r in rows]


@router.get("/audit")
async def list_audit(limit: int = 100, user: dict[str, Any] = Depends(require("audit:read"))):
    rows = await db.audit_logs.find().sort("ts", -1).to_list(limit)
    return [clean(r) for r in rows]


@router.patch("/config/tax/{key}", response_model=TaxConfig)
async def patch_tax(key: str, body: TaxConfigPatch, user: dict[str, Any] = Depends(require("config:manage"))):
    doc = await db.tax_config.find_one({"key": key})
    if not doc:
        raise HTTPException(status_code=404, detail="Unknown statutory key")
    if body.rate_pct < 0 or body.rate_pct > 100:
        raise HTTPException(status_code=422, detail="Rate must be between 0 and 100")
    await db.tax_config.update_one(
        {"key": key},
        {"$set": {"rate_pct": body.rate_pct, "effective_from": body.effective_from or datetime.now().strftime("%Y-%m-%d"),
                  "source": body.source or doc.get("source", ""), "updated_by": user["id"],
                  "updated_by_name": user["name"], "updated_at": datetime.now().replace(tzinfo=None)}},
    )
    await db.audit_logs.insert_one({
        "id": "", "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"], "user_name": user["name"],
        "action": "update", "entity": "tax_config", "entity_id": key, "project_id": "",
        "summary": f"Statutory {doc.get('label', key)} changed to {body.rate_pct}% (effective {body.effective_from or 'today'}) — source: {body.source or doc.get('source', '')}",
    })
    fresh = await db.tax_config.find_one({"key": key})
    return clean(fresh)
