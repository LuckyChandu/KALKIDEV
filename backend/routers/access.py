"""Project access grants: admins grant / revoke project visibility by user, department,
designation or role, at read or write level. Revocation is a soft flag (history kept)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.audit import audit, now
from lib.authz import ROLE_LABELS, require, visible_project
from lib.db import db
from models.erp import ProjectAccessCreate, clean

router = APIRouter()

SCOPES = {"user", "department", "designation", "role"}


@router.get("/directory/users")
async def directory(user: dict[str, Any] = Depends(require("project:read"))):
    """Lightweight people list for assignee / grant pickers (no secrets)."""
    rows = await db.users.find({"active": True}, {"_id": 0, "password_hash": 0}).sort("name", 1).to_list(500)
    return [{"id": r["id"], "name": r["name"], "role": r.get("role", ""),
             "role_label": ROLE_LABELS.get(r.get("role", ""), r.get("role", "")),
             "department": r.get("department", ""), "designation": r.get("designation", "")} for r in rows]


@router.get("/projects/{project_id}/access")
async def list_access(project_id: str, user: dict[str, Any] = Depends(require("user:manage"))):
    await visible_project(project_id, user)
    rows = await db.project_access.find({"project_id": project_id}).sort("created_at", -1).to_list(300)
    return [clean(r) for r in rows]


@router.post("/projects/{project_id}/access")
async def grant_access(project_id: str, body: ProjectAccessCreate, user: dict[str, Any] = Depends(require("user:manage"))):
    project = await visible_project(project_id, user)
    if body.scope_type not in SCOPES:
        raise HTTPException(status_code=422, detail="Scope must be user, department, designation or role")
    if body.access not in ("read", "write"):
        raise HTTPException(status_code=422, detail="Access must be read or write")
    value = body.scope_value.strip()
    if not value:
        raise HTTPException(status_code=422, detail="Choose who gets access")
    label = value
    if body.scope_type == "user":
        target = await db.users.find_one({"id": value})
        if not target:
            raise HTTPException(status_code=404, detail="User not found")
        label = target["name"]
    elif body.scope_type == "role":
        if value not in ROLE_LABELS:
            raise HTTPException(status_code=422, detail="Unknown role")
        label = ROLE_LABELS[value]
    dup = await db.project_access.find_one({"project_id": project_id, "active": True, "scope_type": body.scope_type,
                                             "scope_value": {"$regex": f"^{value}$", "$options": "i"}})
    if dup:
        await db.project_access.update_one({"id": dup["id"]}, {"$set": {"access": body.access}})
        await audit(user, "update", "project_access", dup["id"], project_id, f"Changed {body.scope_type} '{label}' to {body.access} access")
        return clean(await db.project_access.find_one({"id": dup["id"]}))
    doc = {"id": str(uuid.uuid4()), "project_id": project_id, "scope_type": body.scope_type, "scope_value": value,
           "scope_label": label, "access": body.access, "active": True, "granted_by_name": user["name"],
           "created_at": now(), "revoked_by_name": "", "revoked_at": None}
    await db.project_access.insert_one(dict(doc))
    await audit(user, "grant", "project_access", doc["id"], project_id,
                f"Granted {body.access} access on {project['code']} to {body.scope_type} '{label}'")
    return clean(doc)


@router.post("/project-access/{grant_id}/revoke")
async def revoke_access(grant_id: str, user: dict[str, Any] = Depends(require("user:manage"))):
    g = await db.project_access.find_one({"id": grant_id})
    if not g or not g.get("active"):
        raise HTTPException(status_code=404, detail="Active grant not found")
    await db.project_access.update_one({"id": grant_id}, {"$set": {"active": False, "revoked_by_name": user["name"], "revoked_at": now()}})
    await audit(user, "revoke", "project_access", grant_id, g["project_id"],
                f"Revoked {g['access']} access for {g['scope_type']} '{g.get('scope_label', g['scope_value'])}'")
    return {"ok": True}
