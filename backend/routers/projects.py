"""Project CRUD + the project workspace bundle. External roles are scoped to linked projects."""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from lib.authz import require, visible_project
from lib.db import db
from models.erp import Project, ProjectCreate, ProjectPatch, clean

router = APIRouter()


async def next_project_code() -> str:
    count = await db.projects.count_documents({})
    return f"P-{datetime.now().year}-{count + 1:03d}"


@router.get("/projects")
async def list_projects(user: dict[str, Any] = Depends(require("project:read"))):
    from lib.authz import access_level, project_scope_query
    from lib.agg import project_financials

    rows = await db.projects.find(project_scope_query(user)).sort("created_at", -1).to_list(500)
    out = []
    for p in rows:
        if await access_level(user, p) is None:
            continue
        clean(p)
        fin = await project_financials(p)
        out.append({"project": p, "financials": fin})
    return out


@router.post("/projects", response_model=Project)
async def create_project(body: ProjectCreate, user: dict[str, Any] = Depends(require("project:write"))):
    if not body.name.strip():
        raise HTTPException(status_code=422, detail="Project name is required")
    doc = body.model_dump()
    doc["id"] = str(uuid.uuid4())
    doc["code"] = await next_project_code()
    doc["status"] = "active"
    doc["created_by"] = user["id"]
    doc["created_at"] = datetime.now().replace(tzinfo=None)
    await db.projects.insert_one(dict(doc))
    from datetime import datetime as dt

    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": dt.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "create", "entity": "project", "entity_id": doc["id"],
        "project_id": doc["id"], "summary": f"Created project {doc['code']} — {doc['name']}",
    })
    return doc


@router.get("/projects/{project_id}")
async def get_project(project_id: str, user: dict[str, Any] = Depends(require("project:read"))):
    from lib.agg import approved_cum_by_boq, boq_items, project_financials

    project = await visible_project(project_id, user)
    fin = await project_financials(project)
    boq = [clean(b) for b in await boq_items(project_id)]
    approved_cum = await approved_cum_by_boq(project_id)
    for b in boq:
        b["executed_qty"] = approved_cum.get(b["id"], 0)
    estimates = [clean(e) for e in await db.estimates.find({"project_id": project_id, "status": {"$ne": "deleted"}}).sort("created_at", -1).to_list(100)]
    return {"project": clean(project), "financials": fin, "boq": boq, "estimates": estimates}


@router.patch("/projects/{project_id}", response_model=Project)
async def patch_project(project_id: str, body: ProjectPatch, user: dict[str, Any] = Depends(require("project:write"))):
    project = await visible_project(project_id, user)
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if updates:
        updates["id"] = project["id"]
        await db.projects.replace_one({"id": project_id}, {**project, **updates})
        from datetime import datetime as dt

        await db.audit_logs.insert_one({
            "id": str(uuid.uuid4()), "ts": dt.now().replace(tzinfo=None), "user_id": user["id"],
            "user_name": user["name"], "action": "update", "entity": "project",
            "entity_id": project_id, "project_id": project_id,
            "summary": f"Updated project {project['code']}: {', '.join(k for k in updates if k != 'id')}",
        })
    fresh = await db.projects.find_one({"id": project_id})
    return clean(fresh)


@router.get("/projects/{project_id}/audit")
async def project_audit(project_id: str, limit: int = Query(50, le=200),
                        user: dict[str, Any] = Depends(require("project:read"))):
    await visible_project(project_id, user)
    rows = await db.audit_logs.find({"project_id": project_id}).sort("ts", -1).to_list(limit)
    return [clean(r) for r in rows]
