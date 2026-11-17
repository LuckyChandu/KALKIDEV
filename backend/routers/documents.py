"""Document upload + AI extraction + reference match verification.

Flow: upload → extract (AI or deterministic parser) → suggestions with confidence scores →
a human with document:verify approves / rejects / remaps each match. Nothing auto-approves.
"""

import os
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse

from lib.authz import require, visible_project
from lib.calc import D
from lib.db import db
from lib.doc_extract import (
    SUPPORTED_EXTENSIONS,
    classify,
    extract_items,
    match_kind,
    match_score,
)
from models.erp import BulkIds, DocumentRec, ReferenceItemCreate, clean

router = APIRouter()

UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", Path(__file__).resolve().parent.parent / "uploads"))
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
EXT_MIME = {
    ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".csv": "text/csv", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def _io_ext(filename: str) -> str:
    return "." + (filename or "").lower().split(".")[-1]


async def _scoped_doc_query(user: dict[str, Any]) -> dict[str, Any]:
    from lib.authz import project_scope_query

    scope = project_scope_query(user)
    if scope:
        ids = await db.projects.find(scope, {"id": 1}).to_list(2000)
        return {"project_id": {"$in": [r["id"] for r in ids]}}
    return {}


async def _doc_bundle(doc_id: str) -> dict[str, Any]:
    doc = await db.documents.find_one({"id": doc_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    items = [clean(i) for i in await db.document_items.find({"document_id": doc_id}).sort("serial_no", 1).to_list(500)]
    matches = [clean(m) for m in await db.match_suggestions.find({"document_id": doc_id}).to_list(500)]
    match_by_item = {m["doc_item_id"]: m for m in matches}
    for item in items:
        item["match"] = match_by_item.get(item["id"])
    return {"document": clean(doc), "items": items, "matches": matches}


@router.get("/documents")
async def list_documents(project_id: str = "", user: dict[str, Any] = Depends(require("document:read"))):
    query = await _scoped_doc_query(user)
    if project_id:
        if query and project_id not in query["project_id"]["$in"]:
            raise HTTPException(status_code=404, detail="Project not found")
        query = {"project_id": project_id}
    rows = await db.documents.find({**query, "deleted": {"$ne": True}}).sort("created_at", -1).to_list(200)
    return [clean(r) for r in rows]


@router.post("/documents/bulk-delete")
async def bulk_delete_documents(body: BulkIds, user: dict[str, Any] = Depends(require("document:write"))):
    """Soft delete: hidden from the list, file + extraction history kept for audit."""
    if not body.ids:
        raise HTTPException(status_code=422, detail="Select at least one document")
    scope = await _scoped_doc_query(user)
    res = await db.documents.update_many({**scope, "id": {"$in": body.ids}, "deleted": {"$ne": True}},
                                         {"$set": {"deleted": True, "deleted_by": user["name"], "deleted_at": datetime.now().replace(tzinfo=None)}})
    await db.audit_logs.insert_one({"id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
                                    "user_name": user["name"], "action": "delete", "entity": "document", "entity_id": "bulk",
                                    "summary": f"Deleted {res.modified_count} documents (soft)"})
    return {"deleted": res.modified_count}


@router.post("/matches/{match_id}/remap-new")
async def remap_to_new_reference(match_id: str, body: ReferenceItemCreate, user: dict[str, Any] = Depends(require("document:verify"))):
    """Remap via the Edit SOR form: create the SOR item (or reuse same code in that schedule) and approve the match to it."""
    if not await db.match_suggestions.find_one({"id": match_id}):
        raise HTTPException(status_code=404, detail="Match suggestion not found")
    if not body.item_code.strip() or not body.description.strip() or not body.source.strip():
        raise HTTPException(status_code=422, detail="Item No., description and SOR are required")
    ref = await db.reference_items.find_one({"item_code": body.item_code.strip(), "source": body.source.strip(), "active": {"$ne": False}})
    if not ref:
        ref = {**body.model_dump(), "id": str(uuid.uuid4()), "item_code": body.item_code.strip(), "source": body.source.strip(),
               "base_rate": float(body.base_rate or 0), "active": True, "version": "1.0",
               "rate_history": [{"rate": float(body.base_rate or 0), "changed_by": user["name"], "changed_at": datetime.now().isoformat()}],
               "created_at": datetime.now().replace(tzinfo=None)}
        await db.reference_items.insert_one(dict(ref))
    return await approve_match(match_id, ref["id"], "", user)


@router.post("/documents", response_model=DocumentRec)
async def upload_document(
    file: UploadFile,
    project_id: str = "",
    title: str = "",
    doc_type: str = "tender",
    user: dict[str, Any] = Depends(require("document:write")),
):
    ext = _io_ext(file.filename or "")
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(status_code=422, detail=f"Unsupported format {ext}. Supported: PDF, XLSX, CSV, DOCX, JPG, PNG")
    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds the 15 MB limit")

    if project_id:
        await visible_project(project_id, user)

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    stored_name = f"{uuid.uuid4().hex}{ext}"
    (UPLOAD_DIR / stored_name).write_bytes(content)

    doc = {
        "id": str(uuid.uuid4()),
        "project_id": project_id,
        "title": (title or os.path.splitext(file.filename or "document")[0])[:120],
        "filename": file.filename or f"upload{ext}",
        "stored_name": stored_name,
        "mime": EXT_MIME.get(ext, "application/octet-stream"),
        "ext": ext,
        "size": len(content),
        "doc_type": doc_type,
        "status": "uploaded",
        "extractor": "",
        "items_count": 0,
        "matched_count": 0,
        "verified_count": 0,
        "extracted_text": "",
        "has_file": True,
        "error": "",
        "uploaded_by": user["id"],
        "uploaded_by_name": user["name"],
        "created_at": datetime.now().replace(tzinfo=None),
    }
    await db.documents.insert_one(dict(doc))
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "upload", "entity": "document", "entity_id": doc["id"],
        "project_id": project_id, "summary": f"Uploaded document {doc['filename']} ({len(content)} bytes)",
    })
    return doc


@router.post("/documents/sample", response_model=DocumentRec)
async def create_sample_document(project_id: str = "", title: str = "Sample Tender BOQ — School Block",
                                 user: dict[str, Any] = Depends(require("document:write"))):
    """Loads the bundled sample tender file so the AI pipeline can be demoed instantly."""
    sample = UPLOAD_DIR / "sample_tender_boq.csv"
    if not sample.exists():
        raise HTTPException(status_code=404, detail="Sample file missing — run the seed script")
    doc = {
        "id": str(uuid.uuid4()),
        "project_id": project_id,
        "title": title[:120],
        "filename": "sample_tender_boq.csv",
        "mime": "text/csv",
        "ext": ".csv",
        "size": sample.stat().st_size,
        "doc_type": "tender",
        "status": "uploaded",
        "extractor": "",
        "items_count": 0, "matched_count": 0, "verified_count": 0,
        "extracted_text": "",
        "has_file": True,
        "error": "",
        "uploaded_by": user["id"],
        "uploaded_by_name": user["name"],
        "created_at": datetime.now().replace(tzinfo=None),
    }
    await db.documents.insert_one(dict(doc))
    return doc


@router.get("/documents/{doc_id}")
async def get_document(doc_id: str, user: dict[str, Any] = Depends(require("document:read"))):
    bundle = await _doc_bundle(doc_id)
    project_id = bundle["document"].get("project_id", "")
    if project_id:
        await visible_project(project_id, user)
    return bundle


@router.get("/documents/{doc_id}/file")
async def get_document_file(doc_id: str, user: dict[str, Any] = Depends(require("document:read"))):
    doc = await db.documents.find_one({"id": doc_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    if doc.get("project_id"):
        await visible_project(doc["project_id"], user)
    if not doc.get("has_file"):
        raise HTTPException(status_code=404, detail="No stored file for this document")
    path = None
    candidates = [UPLOAD_DIR / doc.get("stored_name", ""), UPLOAD_DIR / doc["filename"]]
    path = next((p for p in candidates if p and p.exists()), None)
    if not path:
        raise HTTPException(status_code=404, detail="File missing from storage")
    import mimetypes

    mime = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
    return StreamingResponse(iter([path.read_bytes()]), media_type=mime,
                             headers={"Content-Disposition": f'inline; filename="{doc["filename"]}"'})


@router.post("/documents/{doc_id}/extract")
async def extract_document(doc_id: str, user: dict[str, Any] = Depends(require("document:write"))):
    doc = await db.documents.find_one({"id": doc_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    if doc.get("status") == "extracting":
        raise HTTPException(status_code=409, detail="Extraction already running")
    if doc.get("project_id"):
        await visible_project(doc["project_id"], user)

    await db.documents.update_one({"id": doc_id}, {"$set": {"status": "extracting", "error": ""}})
    try:
        path = None
        if doc.get("has_file"):
            for candidate in (UPLOAD_DIR / doc.get("stored_name", ""), UPLOAD_DIR / doc["filename"]):
                if candidate and candidate.exists():
                    path = str(candidate)
                    break
        if not path:
            raise HTTPException(status_code=404, detail="File missing from storage")

        items, extractor = await extract_items(path, doc.get("mime", ""), doc["filename"], doc["ext"])

        await db.document_items.delete_many({"document_id": doc_id})
        await db.match_suggestions.delete_many({"document_id": doc_id})

        refs = await db.reference_items.find({"active": True}).to_list(2000)
        preview_parts: list[str] = []
        if doc["ext"] in (".xlsx", ".csv", ".docx"):
            preview = path.read_text("utf-8", errors="ignore")[:1200] if doc["ext"] == ".csv" else ""
            preview_parts.append(preview)

        serial = 0
        matched = 0
        for raw in items:
            serial += 1
            item_id = str(uuid.uuid4())
            item_doc = {
                "id": item_id, "document_id": doc_id, "serial_no": serial,
                "item_code": str(raw.get("item_code") or ""), "description": str(raw.get("description") or ""),
                "unit": str(raw.get("unit") or ""), "quantity": raw.get("quantity"),
                "rate": raw.get("rate"), "page_hint": str(raw.get("page_hint") or ""),
            }
            await db.document_items.insert_one(item_doc)

            best, best_score = None, 0.0
            for ref in refs:
                score = match_score(raw, ref)
                # an exact code+unit hit always wins over a merely similar description
                if match_kind(raw, ref, score) == "exact":
                    score = max(score, 0.9)
                if score > best_score:
                    best, best_score = ref, score
            kind = match_kind(raw, best, best_score)
            if kind != "unmatched":
                matched += 1
            await db.match_suggestions.insert_one({
                "id": str(uuid.uuid4()), "document_id": doc_id, "doc_item_id": item_id,
                "doc_description": item_doc["description"], "doc_item_code": item_doc["item_code"],
                "reference_item_id": best["id"] if best else "",
                "reference_code": best["item_code"] if best else "",
                "reference_description": best["description"] if best else "",
                "reference_unit": best["unit"] if best else "",
                "reference_rate": best["base_rate"] if best else None,
                "score": best_score, "kind": kind, "status": "pending",
                "created_at": datetime.now().replace(tzinfo=None),
            })

        await db.documents.update_one(
            {"id": doc_id},
            {"$set": {"status": "extracted", "extractor": extractor, "items_count": serial,
                      "matched_count": matched, "verified_count": 0,
                      "extracted_text": "\n".join(preview_parts)}},
        )
        await db.audit_logs.insert_one({
            "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
            "user_name": user["name"], "action": "extract", "entity": "document", "entity_id": doc_id,
            "project_id": doc.get("project_id", ""),
            "summary": f"AI extraction on {doc['filename']}: {serial} items, {matched} reference matches suggested",
        })
        return await _doc_bundle(doc_id)
    except HTTPException:
        await db.documents.update_one({"id": doc_id}, {"$set": {"status": "failed"}})
        raise
    except Exception as exc:
        await db.documents.update_one({"id": doc_id}, {"$set": {"status": "failed", "error": str(exc)[:300]}})
        raise HTTPException(status_code=502, detail=f"Extraction failed: {exc}") from exc


@router.post("/matches/{match_id}/approve")
async def approve_match(match_id: str, reference_item_id: str = "", body_note: str = "",
                        user: dict[str, Any] = Depends(require("document:verify"))):
    match = await db.match_suggestions.find_one({"id": match_id})
    if not match:
        raise HTTPException(status_code=404, detail="Match suggestion not found")
    ref_id = reference_item_id or match.get("reference_item_id", "")
    if not ref_id:
        raise HTTPException(status_code=422, detail="Select a reference item to map before approving")
    ref = await db.reference_items.find_one({"id": ref_id})
    if not ref:
        raise HTTPException(status_code=404, detail="Reference item not found")
    await db.match_suggestions.update_one(
        {"id": match_id},
        {"$set": {"status": "approved", "reference_item_id": ref_id, "reference_code": ref["item_code"],
                  "reference_description": ref["description"], "reference_unit": ref["unit"],
                  "reference_rate": ref.get("base_rate"), "verified_by": user["id"],
                  "verified_by_name": user["name"], "verified_at": datetime.now().replace(tzinfo=None)}},
    )
    doc = await db.documents.find_one({"id": match["document_id"]})
    verified = await db.match_suggestions.count_documents({"document_id": match["document_id"], "status": "approved"})
    await db.documents.update_one({"id": match["document_id"]}, {"$set": {"verified_count": verified}})
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "approve", "entity": "reference_match", "entity_id": match_id,
        "project_id": (doc or {}).get("project_id", ""),
        "summary": f"Approved match '{(match.get('doc_description') or '')[:60]}' → {ref['item_code']} ({ref.get('source')})",
    })
    return await _doc_bundle(match["document_id"])


@router.post("/matches/{match_id}/reject")
async def reject_match(match_id: str, reason: str = "Not a valid match",
                       user: dict[str, Any] = Depends(require("document:verify"))):
    match = await db.match_suggestions.find_one({"id": match_id})
    if not match:
        raise HTTPException(status_code=404, detail="Match suggestion not found")
    await db.match_suggestions.update_one(
        {"id": match_id},
        {"$set": {"status": "rejected", "reject_reason": reason[:300], "verified_by": user["id"],
                  "verified_by_name": user["name"], "verified_at": datetime.now().replace(tzinfo=None)}},
    )
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "ts": datetime.now().replace(tzinfo=None), "user_id": user["id"],
        "user_name": user["name"], "action": "reject", "entity": "reference_match", "entity_id": match_id,
        "project_id": "", "summary": f"Rejected match for '{(match.get('doc_description') or '')[:60]}': {reason[:120]}",
    })
    return await _doc_bundle(match["document_id"])
