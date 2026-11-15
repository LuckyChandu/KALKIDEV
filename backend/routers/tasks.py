"""Work breakdown structure & tasks: hierarchical WBS codes, assignees, deadlines,
priorities, status/progress with a change history, and overdue tracking."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from lib.audit import audit, now
from lib.authz import can, require, scoped_project_ids, visible_project
from lib.dates import today_iso
from lib.db import db
from models.erp import WbsTaskCreate, WbsTaskPatch, clean

router = APIRouter()

PRIORITIES = ["low", "medium", "high", "critical"]
STATUSES = ["todo", "in_progress", "blocked", "done"]


def _code_key(code: str) -> list[int]:
    return [int(p) if p.isdigit() else 0 for p in code.split(".")]


def _shape(t: dict[str, Any], today: str) -> dict[str, Any]:
    clean(t)
    t["overdue"] = bool(t.get("due_date")) and t["due_date"] < today and t.get("status") != "done"
    t["days_overdue"] = 0
    if t["overdue"]:
        from datetime import date
        t["days_overdue"] = (date.fromisoformat(today) - date.fromisoformat(t["due_date"])).days
    return t


async def _assignee(assignee_id: str) -> str:
    if not assignee_id:
        return ""
    u = await db.users.find_one({"id": assignee_id, "active": True})
    if not u:
        raise HTTPException(status_code=422, detail="Assignee not found or inactive")
    return u["name"]


def _check_dates(start: str, due: str) -> None:
    if start and due and due < start:
        raise HTTPException(status_code=422, detail="Due date cannot be before start date")


@router.get("/projects/{project_id}/tasks")
async def project_tasks(project_id: str, user: dict[str, Any] = Depends(require("project:read"))):
    await visible_project(project_id, user)
    today = today_iso()
    rows = await db.wbs_tasks.find({"project_id": project_id, "deleted": {"$ne": True}}).to_list(2000)
    rows.sort(key=lambda r: _code_key(r.get("wbs_code", "0")))
    return [_shape(r, today) for r in rows]


@router.get("/tasks")
async def all_tasks(mine: bool = False, overdue: bool = False, user: dict[str, Any] = Depends(require("project:read"))):
    today = today_iso()
    q: dict[str, Any] = {"project_id": {"$in": await scoped_project_ids(user)}, "deleted": {"$ne": True}}
    if mine:
        q["assignee_id"] = user["id"]
    if overdue:
        q["due_date"] = {"$lt": today, "$ne": ""}
        q["status"] = {"$ne": "done"}
    rows = await db.wbs_tasks.find(q).sort("due_date", 1).to_list(2000)
    return [_shape(r, today) for r in rows]


@router.post("/projects/{project_id}/tasks")
async def create_task(project_id: str, body: WbsTaskCreate, user: dict[str, Any] = Depends(require("task:write"))):
    project = await visible_project(project_id, user)
    if not body.title.strip():
        raise HTTPException(status_code=422, detail="Task title is required")
    if body.priority not in PRIORITIES:
        raise HTTPException(status_code=422, detail="Unknown priority")
    _check_dates(body.start_date, body.due_date)
    if body.parent_id:
        parent = await db.wbs_tasks.find_one({"id": body.parent_id, "project_id": project_id})
        if not parent:
            raise HTTPException(status_code=422, detail="Parent WBS item not in this project")
        siblings = await db.wbs_tasks.count_documents({"project_id": project_id, "parent_id": body.parent_id})
        code, level = f"{parent['wbs_code']}.{siblings + 1}", parent.get("level", 1) + 1
    else:
        roots = await db.wbs_tasks.count_documents({"project_id": project_id, "parent_id": ""})
        code, level = str(roots + 1), 1
    boq_label = ""
    if body.boq_item_id:
        b = await db.boq_items.find_one({"id": body.boq_item_id, "project_id": project_id})
        if not b:
            raise HTTPException(status_code=422, detail="BOQ item not in this project")
        boq_label = f"{b.get('serial_no')}. {str(b.get('description', ''))[:60]}"
    doc = {
        **body.model_dump(), "id": str(uuid.uuid4()), "project_id": project_id, "wbs_code": code, "level": level,
        "title": body.title.strip(), "assignee_name": await _assignee(body.assignee_id), "boq_label": boq_label,
        "status": "todo", "progress": 0, "created_by": user["id"], "created_by_name": user["name"],
        "created_at": now(), "updated_at": now(),
        "history": [{"ts": now(), "by": user["name"], "change": "Task created"}],
    }
    await db.wbs_tasks.insert_one(dict(doc))
    await audit(user, "create", "task", doc["id"], project_id, f"WBS {code} '{doc['title']}' created in {project['code']}")
    return _shape(doc, today_iso())


@router.patch("/tasks/{task_id}")
async def patch_task(task_id: str, body: WbsTaskPatch, user: dict[str, Any] = Depends(require("project:read"))):
    task = await db.wbs_tasks.find_one({"id": task_id, "deleted": {"$ne": True}})
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    await visible_project(task["project_id"], user)
    manager = can(user, "task:write")
    if not manager and task.get("assignee_id") != user["id"]:
        raise HTTPException(status_code=403, detail="Only the assignee or a planner can update this task")
    raw = {k: v for k, v in body.model_dump().items() if v is not None}
    remark = raw.pop("remark", "")
    if not manager and set(raw) - {"status", "progress"}:
        raise HTTPException(status_code=403, detail="Assignees may only update status and progress")
    if "priority" in raw and raw["priority"] not in PRIORITIES:
        raise HTTPException(status_code=422, detail="Unknown priority")
    if "status" in raw and raw["status"] not in STATUSES:
        raise HTTPException(status_code=422, detail="Unknown status")
    if "progress" in raw:
        raw["progress"] = max(0.0, min(100.0, float(raw["progress"])))
    if raw.get("status") == "done":
        raw["progress"] = 100.0
        raw["completed_at"] = now()
    elif raw.get("progress") == 100.0 and "status" not in raw:
        raw["status"] = "done"
        raw["completed_at"] = now()
    _check_dates(raw.get("start_date", task.get("start_date", "")), raw.get("due_date", task.get("due_date", "")))
    if "assignee_id" in raw:
        raw["assignee_name"] = await _assignee(raw["assignee_id"])
    changes = [f"{k}: {task.get(k, '') or '—'} → {v or '—'}" for k, v in raw.items()
               if k not in ("assignee_name", "completed_at") and task.get(k) != v]
    if remark:
        changes.append(f"remark: {remark[:300]}")
    if not changes:
        return _shape(task, today_iso())
    raw["updated_at"] = now()
    await db.wbs_tasks.update_one({"id": task_id}, {"$set": raw, "$push": {"history": {"ts": now(), "by": user["name"], "change": "; ".join(changes)}}})
    await audit(user, "update", "task", task_id, task["project_id"], f"WBS {task['wbs_code']}: {'; '.join(changes)[:200]}")
    return _shape(await db.wbs_tasks.find_one({"id": task_id}), today_iso())
