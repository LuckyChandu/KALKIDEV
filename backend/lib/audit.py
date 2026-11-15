"""Small shared audit-trail writer used by the newer modules."""

import uuid
from datetime import datetime
from typing import Any

from lib.db import db


def now() -> datetime:
    return datetime.now().replace(tzinfo=None)


async def audit(user: dict[str, Any], action: str, entity: str, entity_id: str, project_id: str, summary: str) -> None:
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": now(), "user_id": user["id"], "user_name": user["name"],
        "action": action, "entity": entity, "entity_id": entity_id, "project_id": project_id, "summary": summary,
    })
