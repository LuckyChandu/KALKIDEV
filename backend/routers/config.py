"""Statutory configuration — version-controlled tax/deduction percentages with effective
dates and source references. Never hardcoded anywhere else."""

from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import Response

from lib.authz import require
from lib.db import db
from models.erp import Branding, BrandingPatch, TaxConfig, TaxConfigPatch, clean

router = APIRouter()

LOGO_PATH = Path(__file__).resolve().parent.parent / "uploads" / "branding_logo.png"
BRANDING_DEFAULTS = Branding().model_dump()


async def get_branding() -> dict[str, Any]:
    doc = await db.app_config.find_one({"key": "branding"}) or {}
    out = {**BRANDING_DEFAULTS, **{k: v for k, v in doc.items() if k in BRANDING_DEFAULTS}}
    out["has_logo"] = LOGO_PATH.exists()
    out["logo_path"] = str(LOGO_PATH) if out["has_logo"] else ""
    return out


@router.get("/config/branding", response_model=Branding)
async def read_branding(user: dict[str, Any] = Depends(require("report:export"))):
    return await get_branding()


@router.put("/config/branding", response_model=Branding)
async def save_branding(body: BrandingPatch, user: dict[str, Any] = Depends(require("config:manage"))):
    if not body.org_name.strip():
        raise HTTPException(status_code=422, detail="Organisation name is required")
    data = body.model_dump()
    data["signatories"] = [s.strip() for s in data["signatories"] if s.strip()][:6]
    await db.app_config.update_one(
        {"key": "branding"},
        {"$set": {**data, "key": "branding", "updated_by_name": user["name"], "updated_at": datetime.now().replace(tzinfo=None)}},
        upsert=True,
    )
    await db.audit_logs.insert_one({
        "id": "", "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"], "user_name": user["name"],
        "action": "update", "entity": "branding", "entity_id": "branding", "project_id": "",
        "summary": f"Updated report branding — {data['org_name']}",
    })
    return await get_branding()


@router.post("/config/branding/logo", response_model=Branding)
async def upload_logo(file: UploadFile, user: dict[str, Any] = Depends(require("config:manage"))):
    content = await file.read()
    if len(content) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Logo must be under 2 MB")
    try:
        from io import BytesIO

        from PIL import Image

        img = Image.open(BytesIO(content)).convert("RGBA")
        img.thumbnail((600, 600))
        LOGO_PATH.parent.mkdir(parents=True, exist_ok=True)
        img.save(LOGO_PATH, "PNG")
    except Exception as exc:
        raise HTTPException(status_code=422, detail="Upload a PNG or JPG image") from exc
    return await get_branding()


@router.get("/config/branding/logo")
async def read_logo(user: dict[str, Any] = Depends(require("report:export"))):
    if not LOGO_PATH.exists():
        raise HTTPException(status_code=404, detail="No logo uploaded")
    return Response(LOGO_PATH.read_bytes(), media_type="image/png")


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
