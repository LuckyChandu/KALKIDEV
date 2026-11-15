// Formatting helpers — Indian numbering (Lakhs & Crores), DD/MM/YYYY dates, status tones.
const inrFormatter = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const inrFormatter0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function inr(value: number | null | undefined, decimals = true): string {
  const n = typeof value === "number" && isFinite(value) ? value : 0;
  return `₹${decimals ? inrFormatter.format(n) : inrFormatter0.format(Math.round(n))}`;
}

export function inrCompact(value: number | null | undefined): string {
  const n = typeof value === "number" && isFinite(value) ? value : 0;
  const abs = Math.abs(n);
  if (abs >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return inr(n);
}

export function num(value: number | null | undefined, dp = 3): string {
  const n = typeof value === "number" && isFinite(value) ? value : 0;
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: dp }).format(n);
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso.slice(0, 10) || "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

export function fmtMonth(yyyymm: string): string {
  const [y, m] = yyyymm.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Number(m) - 1]} ${String(y).slice(2)}`;
}

export function titleize(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export const STATUS_TONE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  submitted: "bg-amber-50 text-amber-800 border-amber-200",
  pending_verification: "bg-amber-50 text-amber-800 border-amber-200",
  checked: "bg-sky-50 text-sky-800 border-sky-200",
  verified: "bg-sky-50 text-sky-800 border-sky-200",
  approved: "bg-emerald-50 text-emerald-800 border-emerald-200",
  certified: "bg-emerald-50 text-emerald-800 border-emerald-200",
  paid: "bg-emerald-600 text-white border-emerald-600",
  rejected: "bg-red-50 text-red-700 border-red-200",
  failed: "bg-red-50 text-red-700 border-red-200",
  active: "bg-emerald-50 text-emerald-800 border-emerald-200",
  completed: "bg-sky-50 text-sky-800 border-sky-200",
  on_hold: "bg-amber-50 text-amber-800 border-amber-200",
  archived: "bg-slate-100 text-slate-600 border-slate-200",
  superseded: "bg-slate-100 text-slate-500 border-slate-200 line-through",
  pending: "bg-amber-50 text-amber-800 border-amber-200",
  exact: "bg-emerald-50 text-emerald-800 border-emerald-200",
  partial: "bg-amber-50 text-amber-800 border-amber-200",
  unmatched: "bg-red-50 text-red-700 border-red-200",
  extracting: "bg-sky-50 text-sky-800 border-sky-200",
  extracted: "bg-sky-50 text-sky-800 border-sky-200",
  uploaded: "bg-slate-100 text-slate-700 border-slate-200",
  todo: "bg-slate-100 text-slate-700 border-slate-200",
  in_progress: "bg-sky-50 text-sky-800 border-sky-200",
  blocked: "bg-red-50 text-red-700 border-red-200",
  done: "bg-emerald-50 text-emerald-800 border-emerald-200",
  overdue: "bg-red-600 text-white border-red-600",
  terminated: "bg-red-50 text-red-700 border-red-200",
  low: "bg-slate-100 text-slate-600 border-slate-200",
  medium: "bg-sky-50 text-sky-800 border-sky-200",
  high: "bg-amber-50 text-amber-800 border-amber-200",
  critical: "bg-red-50 text-red-700 border-red-200",
  read: "bg-slate-100 text-slate-700 border-slate-200",
  write: "bg-emerald-50 text-emerald-800 border-emerald-200",
  purchase: "bg-amber-50 text-amber-800 border-amber-200",
  sales: "bg-emerald-50 text-emerald-800 border-emerald-200",
  received: "bg-emerald-50 text-emerald-800 border-emerald-200",
  changed: "bg-amber-50 text-amber-800 border-amber-200",
  added: "bg-emerald-50 text-emerald-800 border-emerald-200",
  removed: "bg-red-50 text-red-700 border-red-200",
  same: "bg-slate-100 text-slate-600 border-slate-200",
  wastage: "bg-red-50 text-red-700 border-red-200",
  under_issued: "bg-amber-50 text-amber-800 border-amber-200",
  within_limit: "bg-emerald-50 text-emerald-800 border-emerald-200",
  no_norm: "bg-slate-100 text-slate-600 border-slate-200",
  no_progress: "bg-slate-100 text-slate-600 border-slate-200",
  in: "bg-emerald-50 text-emerald-800 border-emerald-200",
  out: "bg-amber-50 text-amber-800 border-amber-200",
};
