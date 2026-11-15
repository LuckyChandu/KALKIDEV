"""PDF report builders (reportlab). Each returns bytes; the reports router streams them."""

from io import BytesIO
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from lib.calc import inr

BRAND_DARK = colors.HexColor("#0B132B")
ACCENT = colors.HexColor("#0284C7")
ROW_ALT = colors.HexColor("#F1F5F9")
HEADER_BG = colors.HexColor("#0B132B")
BORDER = colors.HexColor("#CBD5E1")

ORG_NAME = "ConstrucERP — Integrated Construction Management"
ORG_SUB = "Estimation | BOQ | Billing | Accounting"


def _money_cells(rows: list[list[Any]], money_cols: set[int]) -> list[list[str]]:
    out = []
    for row in rows:
        out.append([inr(v) if (i in money_cols and isinstance(v, (int, float))) else str(v) for i, v in enumerate(row)])
    return out


def pdf_report(
    title: str,
    subtitle: str,
    meta: list[tuple[str, str]],
    blocks: list[dict[str, Any]],
    signatures: list[str] | None = None,
    footer_note: str = "",
    branding: dict[str, Any] | None = None,
) -> bytes:
    """blocks: [{"heading": str|None, "columns": [labels], "rows": [[...]], "totals": [..]|None,
    "money_cols": [ints], "aligns": ["L"/"R"/"C"]*n, "col_widths": [mm]*n|None}]"""
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=A4, leftMargin=14 * mm, rightMargin=14 * mm, topMargin=14 * mm, bottomMargin=18 * mm,
        title=title,
    )
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=15, textColor=BRAND_DARK, spaceAfter=1)
    h2s = ParagraphStyle("h2s", parent=styles["Normal"], fontName="Helvetica", fontSize=9, textColor=colors.HexColor("#475569"))
    org = ParagraphStyle("org", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=10, textColor=ACCENT)
    meta_s = ParagraphStyle("meta", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, textColor=colors.HexColor("#334155"))
    head_s = ParagraphStyle("head", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8.5, textColor=colors.white)
    cell_s = ParagraphStyle("cell", parent=styles["Normal"], fontName="Helvetica", fontSize=8)
    cell_r = ParagraphStyle("cellr", parent=cell_s, alignment=2)
    cell_c = ParagraphStyle("cellc", parent=cell_s, alignment=1)

    def cell(v: Any, align: str) -> Paragraph:
        st = cell_r if align == "R" else cell_c if align == "C" else cell_s
        return Paragraph(str(v), st)

    brand = branding or {}
    org_name = brand.get("org_name") or ORG_NAME
    org_sub = brand.get("department") or ORG_SUB
    address = brand.get("address") or ""
    if brand.get("signatories"):
        signatures = list(brand["signatories"])
    if brand.get("footer_note"):
        footer_note = f"{footer_note} {brand['footer_note']}".strip()

    header_text = [Paragraph(org_name, org), Paragraph(org_sub, h2s)]
    if address:
        header_text.append(Paragraph(address, h2s))
    logo_path = brand.get("logo_path") or ""
    if logo_path:
        from reportlab.platypus import Image as RLImage

        logo = RLImage(logo_path, width=18 * mm, height=18 * mm, kind="proportional")
        header = Table([[logo, header_text]], colWidths=[22 * mm, 160 * mm])
        header.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
        head_flow: list[Any] = [header]
    else:
        head_flow = header_text

    story: list[Any] = [
        *head_flow,
        HRFlowable(width="100%", thickness=1, color=BRAND_DARK, spaceBefore=3, spaceAfter=6),
        Paragraph(title, h1),
        Paragraph(subtitle, h2s),
        Spacer(1, 6),
    ]
    if meta:
        meta_rows = [[Paragraph(f"<b>{k}:</b>", meta_s), Paragraph(str(v), meta_s)] for k, v in meta]
        mt = Table(meta_rows, colWidths=[38 * mm, 155 * mm])
        mt.setStyle(TableStyle([
            ("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ]))
        story.append(mt)
        story.append(Spacer(1, 8))

    for block in blocks:
        if block.get("heading"):
            story.append(Paragraph(str(block["heading"]), ParagraphStyle(
                "bh", parent=styles["Heading3"], fontName="Helvetica-Bold", fontSize=10,
                textColor=BRAND_DARK, spaceBefore=8, spaceAfter=3)))
        cols = block["columns"]
        aligns = block.get("aligns") or ["L"] * len(cols)
        rows = _money_cells(block.get("rows", []), set(block.get("money_cols") or []))
        totals = block.get("totals")
        data = [[Paragraph(str(c), head_s) for c in cols]]
        for row in rows:
            data.append([cell(v, aligns[i] if i < len(aligns) else "L") for i, v in enumerate(row)])
        style = [
            ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
            ("GRID", (0, 0), (-1, -1), 0.4, BORDER),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ]
        for r in range(1, len(data)):
            if r % 2 == 0:
                style.append(("BACKGROUND", (0, r), (-1, r), ROW_ALT))
        if totals:
            trow = [Paragraph(str(v), ParagraphStyle("t", parent=cell_s if i == 0 else cell_r, fontName="Helvetica-Bold")) for i, v in enumerate(totals)]
            data.append(trow)
            style.append(("BACKGROUND", (0, len(data) - 1), (-1, len(data) - 1), colors.HexColor("#E0F2FE")))
        col_widths = block.get("col_widths")
        width = col_widths or [(182 * mm / len(cols))] * len(cols)
        story.append(Table(data, colWidths=width, repeatRows=1, style=TableStyle(style)))
        story.append(Spacer(1, 4))

    if signatures:
        story.append(Spacer(1, 22))
        sig_rows, sig_cells = [], 3
        padded = signatures + [""] * (sig_cells - len(signatures) % sig_cells if len(signatures) % sig_cells else 0)
        for i in range(0, len(padded), sig_cells):
            chunk = padded[i : i + sig_cells]
            sig_rows.append([Paragraph(f"<b>{c}</b>" if c else "", cell_s) for c in chunk])
            sig_rows.append([Paragraph("_" * 22, cell_s) for _ in chunk])
            sig_rows.append([Paragraph("(Signature with date & stamp)", ParagraphStyle("sig", parent=cell_s, fontSize=6.5, textColor=colors.HexColor("#64748B"))) for _ in chunk])
        story.append(Table(sig_rows, colWidths=[60 * mm] * sig_cells, style=TableStyle([
            ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ])))

    if footer_note:
        story.append(Spacer(1, 8))
        story.append(Paragraph(footer_note, ParagraphStyle("fn", parent=styles["Normal"], fontSize=7.5, textColor=colors.HexColor("#64748B"))))

    def on_page(canvas, doc_):
        canvas.saveState()
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(colors.HexColor("#64748B"))
        canvas.drawString(14 * mm, 10 * mm, f"{org_name} — computer-generated record")
        canvas.drawRightString(196 * mm, 10 * mm, f"Page {doc_.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
    return buf.getvalue()
