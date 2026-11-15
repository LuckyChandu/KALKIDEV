"""Centralized calculation engine — every module borrows these so formulas stay consistent.

Money uses Decimal with ROUND_HALF_UP at 2 dp; quantities round at 3 dp (IS 1200 practice).
"""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Iterable

MONEY = Decimal("0.01")
QTY = Decimal("0.001")


def D(value: Any, default: str = "0") -> Decimal:
    try:
        return Decimal(str(value if value not in (None, "") else default))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal(default)


def money(value: Any) -> float:
    return float(D(value).quantize(MONEY, rounding=ROUND_HALF_UP))


def qty(value: Any, places: int = 3) -> float:
    q = Decimal(1).scaleb(-places)
    return float(D(value).quantize(q, rounding=ROUND_HALF_UP))


def entry_qty(length: Any, breadth: Any, depth: Any, nos: Any) -> float:
    """IS 1200 line measurement: L x B x D/H x N."""
    return qty(D(length) * D(breadth) * D(depth) * D(nos))


def sheet_total(entries: Iterable[dict[str, Any]]) -> float:
    return qty(sum(D(e.get("qty")) for e in entries or []))


def line_amount(quantity: Any, rate: Any) -> float:
    return money(D(quantity) * D(rate))


def sum_amounts(lines: Iterable[dict[str, Any]], key: str = "amount") -> float:
    return money(sum(D(l.get(key)) for l in lines or []))


def statutory_deductions(gross: Any, rates: dict[str, float]) -> dict[str, float]:
    """Percentages come from the effective tax_config collection — never hardcoded here."""
    g = D(gross)

    def pct(name: str) -> Decimal:
        return D(rates.get(name, 0))

    retention = g * pct("retention") / 100
    tds_it = g * pct("tds_it") / 100
    gst_tds = g * pct("gst_tds") / 100
    labour_cess = g * pct("labour_cess") / 100
    total = retention + tds_it + gst_tds + labour_cess
    return {
        "retention": money(retention),
        "tds_it": money(tds_it),
        "gst_tds": money(gst_tds),
        "labour_cess": money(labour_cess),
        "total_deductions": money(total),
    }


def net_payable(gross: Any, ded: dict[str, Any], advance_recovery: Any = 0,
                others: Iterable[dict[str, Any]] | None = None) -> float:
    others_total = sum(D(o.get("amount")) for o in others or [])
    return money(D(gross) - D(ded.get("total_deductions")) - D(advance_recovery) - others_total)


def inr(value: Any, with_symbol: bool = True) -> str:
    """Indian comma grouping: 12345678.5 -> '1,23,45,678.50'."""
    d = D(value).quantize(MONEY, rounding=ROUND_HALF_UP)
    negative = d < 0
    d = abs(d)
    whole, frac = divmod(d, 1)
    s = str(int(whole))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    frac_str = f"{int(frac * 100):02d}"
    out = f"{s}.{frac_str}"
    if negative:
        out = f"-{out}"
    return f"₹{out}" if with_symbol else out
