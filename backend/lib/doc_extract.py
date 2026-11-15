"""Document intelligence pipeline: extract construction line items from uploaded files and
score them against the master SOR/DSR/SSR reference library.

- PDF / images: Gemini multimodal extraction (FileContentWithMimeType requires Gemini).
- XLSX / CSV: local pandas parsing (deterministic, no tokens spent).
- DOCX: unzip + XML text, then Gemini on the extracted plain text.
- Matching: item-code match + description similarity; results are SUGGESTIONS with a
  confidence score. Nothing is auto-approved — a human verifies each match.
"""

import io
import json
import logging
import os
import re
import uuid
import zipfile
from datetime import datetime, timezone
from difflib import SequenceMatcher
from typing import Any

logger = logging.getLogger(__name__)

GEMINI_MODEL = "gemini-2.5-flash"
SUPPORTED_EXTENSIONS = {".pdf", ".xlsx", ".csv", ".docx", ".jpg", ".jpeg", ".png", ".webp"}

EXTRACT_SYSTEM_PROMPT = (
    "You are a quantity-assistant for construction documents (tender BOQs, schedules of "
    "rates, measurement sheets, invoices). Extract every construction line item. Respond "
    "with STRICT JSON only, no prose, no markdown fences: "
    '{"items": [{"item_code": string or "", "description": string, "unit": string or "", '
    '"quantity": number or null, "rate": number or null, "page_hint": string or ""}]}. '
    "Keep the description verbatim from the document. Use the document's own item numbers "
    "for item_code. If nothing extractable, return {\"items\": []}."
)


def normalize_text(s: str) -> str:
    s = s.lower()
    s = re.sub(r"[^a-z0-9\s.]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def similarity(a: str, b: str) -> float:
    na, nb = normalize_text(a), normalize_text(b)
    if not na or not nb:
        return 0.0
    seq = SequenceMatcher(None, na, nb).ratio()
    ta, tb = set(na.split()), set(nb.split())
    jac = len(ta & tb) / len(ta | tb) if ta and tb else 0.0
    return round(0.55 * seq + 0.45 * jac, 4)


def match_score(item: dict[str, Any], ref: dict[str, Any]) -> float:
    """Description similarity dominates; an exact item-code hit and a unit match add confidence.
    Containment (shared tokens / shorter description) tolerates paraphrased tender wording."""
    desc, rdesc = item.get("description") or "", ref.get("description") or ""
    na, nb = normalize_text(desc), normalize_text(rdesc)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 0.99
    ta, tb = set(na.split()), set(nb.split())
    containment = len(ta & tb) / min(len(ta), len(tb)) if ta and tb else 0.0
    seq = SequenceMatcher(None, na, nb).ratio()
    score = 0.55 * containment + 0.35 * seq
    ic, rc = normalize_text(str(item.get("item_code") or "")), normalize_text(str(ref.get("item_code") or ""))
    if ic and rc and ic == rc and "." in rc:
        score += 0.10
    if normalize_text(item.get("unit") or "") and normalize_text(item.get("unit") or "") == normalize_text(ref.get("unit") or ""):
        score += 0.06
    return round(min(score, 0.99), 4)


def classify(score: float) -> str:
    if score >= 0.85:
        return "exact"
    if score >= 0.5:
        return "partial"
    return "unmatched"


def match_kind(item: dict[str, Any], ref: dict[str, Any] | None, score: float) -> str:
    """Exact Match ONLY when both the schedule code and the unit equal the library record;
    otherwise the description score decides partial / unmatched."""
    if not ref:
        return "unmatched"
    code_ok = normalize_text(str(item.get("item_code") or "")) == normalize_text(str(ref.get("item_code") or "")) != ""
    unit_ok = normalize_text(item.get("unit") or "") == normalize_text(ref.get("unit") or "") != ""
    if code_ok and unit_ok:
        return "exact"
    return "partial" if score >= 0.5 else "unmatched"


# ---------------------------------------------------------------- file parsing

def _xlsx_csv_items(path: str, ext: str) -> list[dict[str, Any]]:
    import pandas as pd

    if ext == ".csv":
        df = pd.read_csv(path, header=None, dtype=str).fillna("")
    else:
        df = pd.read_excel(path, header=None, dtype=str).fillna("")
    rows = df.values.tolist()

    header_idx, colmap = -1, {}
    synonyms = {
        "code": ["code", "item code", "item no", "item no.", "sr no", "sr. no", "item"],
        "description": ["description", "item description", "particulars", "narration", "details"],
        "unit": ["unit", "uom", "measurement"],
        "quantity": ["qty", "quantity", "no", "nos"],
        "rate": ["rate", "rate (inr)", "unit rate", "approved rate"],
    }
    for i, row in enumerate(rows[:15]):
        lowered = [normalize_text(str(c)) for c in row]
        mapped: dict[str, int] = {}
        for key, names in synonyms.items():
            for j, cell in enumerate(lowered):
                if cell in names and key not in mapped:
                    mapped[key] = j
        if "description" in mapped and ("unit" in mapped or "rate" in mapped or "quantity" in mapped):
            header_idx, colmap = i, mapped
            break
    if header_idx < 0:
        colmap = {"code": 0, "description": 1, "unit": 2, "quantity": 3, "rate": 4}
        header_idx = -1

    items: list[dict[str, Any]] = []
    for row in rows[header_idx + 1:]:
        cells = [str(c).strip() for c in row] + [""] * 6
        desc = cells[colmap.get("description", 1)]
        if not desc or normalize_text(desc) in {"description", "particulars", "item description"}:
            continue

        def num(col: str) -> float | None:
            raw = cells[colmap[col]] if col in colmap else ""
            raw = re.sub(r"[^0-9.\-]", "", raw)
            try:
                return float(raw) if raw not in ("", "-") else None
            except ValueError:
                return None

        items.append(
            {
                "item_code": cells[colmap["code"]] if "code" in colmap else "",
                "description": desc,
                "unit": cells[colmap["unit"]] if "unit" in colmap else "",
                "quantity": num("quantity"),
                "rate": num("rate"),
                "page_hint": "",
            }
        )
    return items[:200]


def _docx_text(path: str) -> str:
    text_parts: list[str] = []
    with zipfile.ZipFile(path) as z:
        with z.open("word/document.xml") as f:
            xml = f.read().decode("utf-8", errors="ignore")
    for para in re.split(r"</w:p>", xml):
        runs = re.findall(r"<w:t[^>]*>([^<]*)</w:t>", para)
        if runs:
            text_parts.append("".join(runs))
    return "\n".join(text_parts)


async def _gemini_extract(path: str, mime: str, filename: str) -> list[dict[str, Any]]:
    from emergentintegrations.llm.chat import FileContentWithMimeType, LlmChat, UserMessage

    api_key = os.environ.get("EMERGENT_LLM_KEY", "")
    if not api_key:
        raise RuntimeError("EMERGENT_LLM_KEY is not configured")
    chat = LlmChat(
        api_key=api_key,
        session_id=f"doc-extract-{uuid.uuid4()}",
        system_message=EXTRACT_SYSTEM_PROMPT,
    ).with_model("gemini", GEMINI_MODEL)
    file_content = FileContentWithMimeType(file_path=path, mime_type=mime)
    response_text = ""
    async for event in chat.stream_message(
        UserMessage(
            text=f"Extract all construction line items from this document ({filename}). Respond with the strict JSON schema.",
            file_contents=[file_content],
        )
    ):
        if hasattr(event, "content") and event.content:
            response_text += event.content
        if type(event).__name__ == "StreamDone":
            break

    cleaned = response_text.strip()
    cleaned = re.sub(r"^```(?:json)?", "", cleaned).strip()
    cleaned = re.sub(r"```$", "", cleaned).strip()
    start = cleaned.find("{")
    # streamed replies can repeat the payload — decode only the first complete JSON object
    data, _ = json.JSONDecoder().raw_decode(cleaned[start:] if start >= 0 else cleaned)
    raw_items = data.get("items", []) if isinstance(data, dict) else data
    items: list[dict[str, Any]] = []
    for it in raw_items[:200]:
        if not isinstance(it, dict) or not (it.get("description") or "").strip():
            continue
        q, r = it.get("quantity"), it.get("rate")

        def as_num(v: Any) -> float | None:
            try:
                return float(v) if v not in (None, "", "null") else None
            except (TypeError, ValueError):
                return None

        items.append(
            {
                "item_code": str(it.get("item_code") or "").strip(),
                "description": str(it.get("description")).strip(),
                "unit": str(it.get("unit") or "").strip(),
                "quantity": as_num(q),
                "rate": as_num(r),
                "page_hint": str(it.get("page_hint") or "").strip(),
            }
        )
    return items


async def extract_items(path: str, mime: str, filename: str, ext: str) -> tuple[list[dict[str, Any]], str]:
    """Returns (items, extractor_label)."""
    if ext in (".xlsx", ".csv"):
        return _xlsx_csv_items(path, ext), "spreadsheet-parser"
    if ext == ".docx":
        text = _docx_text(path)
        tmp = f"{path}.txt"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text[:60000])
        try:
            return await _gemini_extract(tmp, "text/plain", filename), f"ai-ocr ({GEMINI_MODEL})"
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
    if ext in (".pdf", ".jpg", ".jpeg", ".png", ".webp"):
        mime = mime or ("application/pdf" if ext == ".pdf" else f"image/{ext.lstrip('.')}")
        return await _gemini_extract(path, mime, filename), f"ai-ocr ({GEMINI_MODEL})"
    raise ValueError(f"Unsupported extraction format: {ext}")


def ts_now() -> datetime:
    return datetime.now(timezone.utc)
