"""Auth & user administration routes. All under /api via the shared api_router."""

from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Response
from pymongo import ASCENDING

from lib.authz import ROLE_LABELS, ROLES, perms_list, require
from lib.db import db
from lib.security import (
    clear_session_cookie,
    create_session,
    destroy_session,
    hash_password,
    require_user,
    set_session_cookie,
    verify_password,
)
from models.erp import (
    LoginRequest,
    LoginResponse,
    UserCreate,
    UserOut,
    UserPatch,
    clean,
)

router = APIRouter()


def user_out(user: dict[str, Any]) -> dict[str, Any]:
    user = clean(dict(user))
    user.pop("password_hash", None)
    user["role_label"] = ROLE_LABELS.get(user.get("role", ""), user.get("role", ""))
    user["permissions"] = perms_list(user)
    return user


@router.post("/auth/login", response_model=LoginResponse)
async def login(body: LoginRequest, response: Response):
    email = body.email.lower().strip()
    user = await db.users.find_one({"email": email})
    if not user or not verify_password(body.password, user.get("password_hash", "")):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.get("active", True):
        raise HTTPException(status_code=403, detail="Account disabled — contact your administrator")
    token = await create_session(user["id"])
    set_session_cookie(response, token)
    return {"user": user_out(user)}


@router.post("/auth/logout")
async def logout(response: Response, user: dict[str, Any] = Depends(require_user)):
    await destroy_session(user.get("token", ""))
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/auth/me", response_model=UserOut)
async def me(user: dict[str, Any] = Depends(require_user)):
    return user_out(user)


@router.get("/users", response_model=list[UserOut])
async def list_users(user: dict[str, Any] = Depends(require("user:manage"))):
    rows = await db.users.find().sort([("name", ASCENDING)]).to_list(500)
    return [user_out(r) for r in rows]


@router.get("/users/contractors", response_model=list[UserOut])
async def list_contractors(user: dict[str, Any] = Depends(require("project:read"))):
    rows = await db.users.find({"role": "contractor", "active": True}).to_list(200)
    return [user_out(r) for r in rows]


@router.get("/users/clients", response_model=list[UserOut])
async def list_clients(user: dict[str, Any] = Depends(require("project:read"))):
    rows = await db.users.find({"role": "client_representative", "active": True}).to_list(200)
    return [user_out(r) for r in rows]


@router.post("/users", response_model=UserOut)
async def create_user(body: UserCreate, user: dict[str, Any] = Depends(require("user:manage"))):
    if body.role not in ROLES:
        raise HTTPException(status_code=422, detail="Unknown role")
    if await db.users.find_one({"email": body.email.lower().strip()}):
        raise HTTPException(status_code=409, detail="A user with this email already exists")
    doc = {
        "id": user["id"] and __import__("uuid").uuid4().__str__(),
        "name": body.name.strip(),
        "email": body.email.lower().strip(),
        "password_hash": hash_password(body.password),
        "role": body.role,
        "phone": body.phone,
        "department": body.department.strip(),
        "designation": body.designation.strip(),
        "active": True,
    }
    import uuid as _uuid

    doc["id"] = str(_uuid.uuid4())
    await db.users.insert_one(dict(doc))
    await db.audit_logs.insert_one({
        "id": str(_uuid.uuid4()), "ts": __import__("datetime").datetime.now().replace(tzinfo=None),
        "user_id": user["id"], "user_name": user["name"], "action": "create",
        "entity": "user", "entity_id": doc["id"], "summary": f"Created user {doc['email']} ({body.role})",
    })
    return user_out(doc)


@router.patch("/users/{user_id}", response_model=UserOut)
async def patch_user(user_id: str, body: UserPatch, user: dict[str, Any] = Depends(require("user:manage"))):
    target = await db.users.find_one({"id": user_id})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    updates: dict[str, Any] = {}
    if body.role is not None:
        if body.role not in ROLES:
            raise HTTPException(status_code=422, detail="Unknown role")
        updates["role"] = body.role
    if body.name is not None:
        updates["name"] = body.name.strip()
    if body.phone is not None:
        updates["phone"] = body.phone
    if body.department is not None:
        updates["department"] = body.department.strip()
    if body.designation is not None:
        updates["designation"] = body.designation.strip()
    if body.active is not None:
        if user_id == user["id"] and not body.active:
            raise HTTPException(status_code=422, detail="You cannot disable your own account")
        updates["active"] = body.active
    if body.password:
        updates["password_hash"] = hash_password(body.password)
    if updates:
        await db.users.update_one({"id": user_id}, {"$set": updates})
        import uuid as _uuid
        from datetime import datetime as _dt

        await db.audit_logs.insert_one({
            "id": str(_uuid.uuid4()), "ts": _dt.now().replace(tzinfo=None),
            "user_id": user["id"], "user_name": user["name"], "action": "update",
            "entity": "user", "entity_id": user_id,
            "summary": f"Updated user {target['email']}: {', '.join(updates.keys())}",
        })
    fresh = await db.users.find_one({"id": user_id})
    return user_out(fresh)
