"""Role-based access control for the construction ERP.

Model: single-organization RBAC (the deployment is one company's instance) plus a
relationship scope for external parties — contractors and client representatives only
see the projects they are linked to. Every route declares its permission through
`require(perm)`; scoped reads go through `visible_project` / `project_scope_query`
so visibility cannot be forgotten. Deny-by-default: an unknown permission denies.
"""

from typing import Any

from fastapi import Depends, HTTPException

from lib.security import require_user

ROLES = [
    "super_admin", "org_admin", "project_manager", "executive_engineer",
    "assistant_engineer", "junior_engineer", "quantity_surveyor",
    "estimation_engineer", "billing_engineer", "accountant", "contractor",
    "client_representative", "auditor", "viewer",
]

ROLE_LABELS = {
    "super_admin": "Super Administrator",
    "org_admin": "Organization Administrator",
    "project_manager": "Project Manager",
    "executive_engineer": "Executive Engineer",
    "assistant_engineer": "Assistant Engineer",
    "junior_engineer": "Junior Engineer",
    "quantity_surveyor": "Quantity Surveyor",
    "estimation_engineer": "Estimation Engineer",
    "billing_engineer": "Billing Engineer",
    "accountant": "Accountant",
    "contractor": "Contractor",
    "client_representative": "Client Representative",
    "auditor": "Auditor",
    "viewer": "Management Viewer",
}

ALL_PERMS = {
    "dashboard:read", "project:read", "project:write",
    "estimate:read", "estimate:write", "estimate:verify", "estimate:approve",
    "mb:read", "mb:write", "mb:submit", "mb:verify", "mb:approve",
    "bill_contractor:read", "bill_contractor:write", "bill_contractor:verify",
    "bill_contractor:approve", "bill_contractor:certify",
    "bill_client:read", "bill_client:write", "bill_client:approve",
    "accounting:read", "accounting:write",
    "reference:read", "reference:write",
    "document:read", "document:write", "document:verify",
    "register:read", "register:write",
    "report:export", "user:manage", "config:manage", "audit:read",
}

_READ = {
    "dashboard:read", "project:read", "estimate:read", "mb:read",
    "bill_contractor:read", "bill_client:read", "accounting:read",
    "reference:read", "document:read", "register:read", "report:export",
}

ROLE_PERMS: dict[str, set[str]] = {
    "super_admin": ALL_PERMS,
    "org_admin": ALL_PERMS,
    "project_manager": _READ | {"project:write", "estimate:approve", "document:verify", "register:write", "audit:read"},
    "executive_engineer": _READ | {
        "estimate:verify", "estimate:approve", "document:verify",
        "mb:verify", "mb:approve",
        "bill_contractor:verify", "bill_contractor:approve", "bill_contractor:certify",
        "bill_client:approve", "register:write", "audit:read",
    },
    "assistant_engineer": _READ | {
        "estimate:verify", "mb:write", "mb:submit", "mb:verify", "document:verify",
        "bill_contractor:write", "bill_contractor:verify", "register:write",
    },
    "junior_engineer": _READ | {"mb:write", "mb:submit", "register:write"},
    "quantity_surveyor": _READ | {
        "estimate:write", "mb:write", "mb:submit", "document:write", "document:verify", "register:write",
    },
    "estimation_engineer": _READ | {
        "estimate:write", "mb:write", "mb:submit", "document:write", "register:write",
    },
    "billing_engineer": _READ | {
        "bill_contractor:write", "bill_contractor:verify", "bill_client:write", "register:write",
    },
    "accountant": _READ | {"accounting:write", "register:write"},
    "contractor": _READ | {"bill_contractor:write", "register:write"},
    "client_representative": _READ | {"bill_client:approve"},
    "auditor": _READ | {"audit:read"},
    "viewer": {"dashboard:read", "project:read", "reference:read"},
}

EXTERNAL_ROLES = {"contractor", "client_representative"}


def can(user: dict[str, Any], perm: str) -> bool:
    return perm in ROLE_PERMS.get(user.get("role", ""), set())


def perms_list(user: dict[str, Any]) -> list[str]:
    return sorted(ROLE_PERMS.get(user.get("role", ""), set()))


def require(perm: str):
    """Route dependency: 401 unauthenticated, 403 when the role lacks the permission."""

    async def _dep(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
        if not can(user, perm):
            raise HTTPException(status_code=403, detail=f"Permission denied: {perm}")
        return user

    return _dep


def project_scope_query(user: dict[str, Any]) -> dict[str, Any]:
    """Extra Mongo filter for the projects list: external parties see only linked projects."""
    role = user.get("role")
    if role == "contractor":
        return {"contractor_user_id": user["id"]}
    if role == "client_representative":
        return {"client_user_id": user["id"]}
    return {}


def _is_scoped(user: dict[str, Any]) -> bool:
    return user.get("role") in EXTERNAL_ROLES


def _related(user: dict[str, Any], project: dict[str, Any]) -> bool:
    return (
        project.get("contractor_user_id") == user["id"]
        or project.get("client_user_id") == user["id"]
    )


async def visible_project(project_id: str, user: dict[str, Any]) -> dict[str, Any]:
    """Fetch a project the caller may see; a foreign project is a 404 (not a 403)."""
    from lib.db import db

    project = await db.projects.find_one({"id": project_id})
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if _is_scoped(user) and not _related(user, project):
        raise HTTPException(status_code=404, detail="Project not found")
    return project


async def scoped_project_ids(user: dict[str, Any]) -> list[str]:
    from lib.db import db

    rows = await db.projects.find(project_scope_query(user), {"id": 1}).to_list(2000)
    return [r["id"] for r in rows]


def ensure_not_self(user: dict[str, Any], doc: dict[str, Any], *fields: str) -> None:
    """Segregation of duties: the actor of a stage may not be the one who did the previous stage."""
    actor = user["id"]
    for f in fields:
        if doc.get(f) == actor:
            raise HTTPException(
                status_code=403,
                detail="Segregation of duties: this action must be performed by a different user",
            )
