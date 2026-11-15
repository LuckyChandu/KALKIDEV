"""Shared Mongo handle — import `client`/`db` from here (server.py, routers, seed.py)."""

import logging
import os
from pathlib import Path

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING, DESCENDING, IndexModel

load_dotenv(Path(__file__).parent.parent / ".env")

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

logger = logging.getLogger(__name__)

# One entry per collection: every field a route filters, sorts, or dedupes on. Applied by ensure_indexes() at startup.
INDEXES: dict[str, list[IndexModel]] = {
    "status_checks": [IndexModel([("timestamp", DESCENDING)], name="timestamp_desc")],
    "users": [IndexModel([("email", ASCENDING)], name="email_unique", unique=True)],
    "sessions": [
        IndexModel([("token", ASCENDING)], name="token_unique", unique=True),
        IndexModel([("expires_at", ASCENDING)], name="expires_at"),
    ],
    "reference_items": [
        IndexModel([("source", ASCENDING), ("item_code", ASCENDING)], name="source_code"),
        IndexModel([("description", ASCENDING)], name="description"),
    ],
    "projects": [
        IndexModel([("code", ASCENDING)], name="code_unique", unique=True),
        IndexModel([("contractor_user_id", ASCENDING)], name="contractor"),
        IndexModel([("client_user_id", ASCENDING)], name="client"),
    ],
    "estimates": [IndexModel([("project_id", ASCENDING), ("created_at", DESCENDING)], name="project_created")],
    "boq_items": [
        IndexModel([("project_id", ASCENDING), ("serial_no", ASCENDING)], name="project_serial"),
        IndexModel([("estimate_item_id", ASCENDING)], name="estimate_item"),
    ],
    "measurement_sheets": [
        IndexModel([("project_id", ASCENDING), ("status", ASCENDING)], name="project_status"),
        IndexModel([("boq_item_id", ASCENDING)], name="boq_item"),
    ],
    "contractor_bills": [IndexModel([("project_id", ASCENDING), ("status", ASCENDING)], name="project_status")],
    "client_bills": [IndexModel([("project_id", ASCENDING), ("status", ASCENDING)], name="project_status")],
    "vouchers": [
        IndexModel([("project_id", ASCENDING), ("created_at", DESCENDING)], name="project_created"),
        IndexModel([("party", ASCENDING)], name="party"),
    ],
    "registers": [IndexModel([("project_id", ASCENDING)], name="project")],
    "documents": [IndexModel([("project_id", ASCENDING), ("created_at", DESCENDING)], name="project_created")],
    "document_items": [IndexModel([("document_id", ASCENDING)], name="document")],
    "match_suggestions": [
        IndexModel([("document_id", ASCENDING)], name="document"),
        IndexModel([("status", ASCENDING)], name="status"),
    ],
    "tax_config": [IndexModel([("key", ASCENDING)], name="key_unique", unique=True)],
    "audit_logs": [
        IndexModel([("ts", DESCENDING)], name="ts_desc"),
        IndexModel([("project_id", ASCENDING), ("ts", DESCENDING)], name="project_ts"),
    ],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        for model in models:  # one at a time so a bad spec skips only itself
            try:
                await db[collection].create_indexes([model])
            except Exception as exc:  # never block boot on an index; the log line names what to fix
                logger.error("ensure_indexes(%s.%s): %s", collection, model.document["name"], exc)
