"""Excel report builders (openpyxl). Returns bytes; the reports router streams them."""

from io import BytesIO
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

DARK = "0B132B"
ACCENT = "0284C7"
BORDER_GRAY = "CBD5E1"
thin = Side(style="thin", color=BORDER_GRAY)
BORDER_ALL = Border(left=thin, right=thin, top=thin, bottom=thin)
INR_FMT = "#,##,##0.00"
QTY_FMT = "#,##,##0.000"


def xlsx_workbook(sheets: list[dict[str, Any]]) -> bytes:
    """sheets: [{"name": str, "title": str|None, "meta": [(k,v)]|None, "columns": [labels],
    "rows": [[...]], "money_cols": [ints], "qty_cols": [ints], "totals": [...]|None,
    "col_widths": [floats]|None}]"""
    wb = Workbook()
    wb.remove(wb.active)
    for sheet in sheets:
        ws = wb.create_sheet(title=str(sheet.get("name", "Sheet"))[:31])
        row_i = 1
        title = sheet.get("title")
        if title:
            ws.cell(row=1, column=1, value=title).font = Font(bold=True, size=13, color=DARK)
            row_i = 2
            sub = sheet.get("subtitle")
            if sub:
                ws.cell(row=2, column=1, value=sub).font = Font(size=9, color="475569")
                row_i = 3
            row_i += 1
        meta = sheet.get("meta")
        if meta:
            for k, v in meta:
                ws.cell(row=row_i, column=1, value=f"{k}:").font = Font(bold=True, size=9)
                ws.cell(row=row_i, column=2, value=str(v)).font = Font(size=9)
                row_i += 1
            row_i += 1
        header_row = row_i
        for c, label in enumerate(sheet["columns"], start=1):
            cell = ws.cell(row=header_row, column=c, value=str(label))
            cell.font = Font(bold=True, color="FFFFFF", size=9)
            cell.fill = PatternFill("solid", fgColor=DARK)
            cell.border = BORDER_ALL
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        ws.row_dimensions[header_row].height = 24

        money_cols = set(sheet.get("money_cols") or [])
        qty_cols = set(sheet.get("qty_cols") or [])
        r = header_row
        for row in sheet.get("rows", []):
            r += 1
            for c, v in enumerate(row, start=1):
                cell = ws.cell(row=r, column=c)
                if c in money_cols or c in qty_cols:
                    try:
                        cell.value = float(v) if v not in ("", None) else None
                    except (TypeError, ValueError):
                        cell.value = v
                    cell.number_format = INR_FMT if c in money_cols else QTY_FMT
                    cell.alignment = Alignment(horizontal="right")
                else:
                    cell.value = v
                    cell.alignment = Alignment(vertical="top", wrap_text=isinstance(v, str) and len(str(v)) > 40)
                cell.font = Font(size=9)
                cell.border = BORDER_ALL
            if (r - header_row) % 2 == 0:
                for c in range(1, len(sheet["columns"]) + 1):
                    ws.cell(row=r, column=c).fill = PatternFill("solid", fgColor="F1F5F9")

        totals = sheet.get("totals")
        if totals:
            r += 1
            for c, v in enumerate(totals, start=1):
                cell = ws.cell(row=r, column=c)
                if c in money_cols or c in qty_cols:
                    try:
                        cell.value = float(v) if v not in ("", None) else None
                    except (TypeError, ValueError):
                        cell.value = v
                    cell.number_format = INR_FMT if c in money_cols else QTY_FMT
                    cell.alignment = Alignment(horizontal="right")
                else:
                    cell.value = v
                cell.font = Font(bold=True, size=9)
                cell.fill = PatternFill("solid", fgColor="E0F2FE")
                cell.border = BORDER_ALL

        widths = sheet.get("col_widths")
        if not widths:
            widths = [max(12, min(60, len(str(l)) * 1.15)) for l in sheet["columns"]]
        for c, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(c)].width = w
        ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
