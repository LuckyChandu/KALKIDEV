import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { STATUS_TONE, inr, titleize } from "@/lib/format";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const TONES: Record<string, string> = {
  sky: "bg-[#F0F9FF] border-[#BAE6FD] text-[#0C4A6E]",
  amber: "bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]",
  emerald: "bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]",
  slate: "bg-white border-slate-200 text-slate-900",
};

export function StatCard({ label, value, sub, tone = "slate", testid }: {
  label: string; value: string; sub?: string; tone?: "sky" | "amber" | "emerald" | "slate"; testid?: string;
}) {
  return (
    <div data-testid={testid} className={cn("rounded-lg border p-4 transition-all duration-200 hover:shadow-sm", TONES[tone])}>
      <p className="text-xs font-semibold uppercase tracking-wider opacity-80">{label}</p>
      <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums leading-none">{value}</p>
      {sub ? <p className="mt-1.5 text-xs opacity-80">{sub}</p> : null}
    </div>
  );
}

export function StatusBadge({ status, testid }: { status: string; testid?: string }) {
  return (
    <Badge data-testid={testid} variant="outline" className={cn("border font-medium", STATUS_TONE[status] ?? STATUS_TONE.draft)}>
      {titleize(status)}
    </Badge>
  );
}

export function Money({ value, className }: { value: number | null | undefined; className?: string }) {
  return <span className={cn("font-mono tabular-nums", className)}>{inr(value)}</span>;
}

export function Empty({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-10 text-center" data-testid="empty-state">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      {hint ? <p className="mt-1 max-w-sm text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2" data-testid="loading-rows">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 w-full animate-pulse rounded-md bg-slate-100" />
      ))}
    </div>
  );
}

export function Progress({ pct, className }: { pct: number; className?: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="h-2 w-full min-w-16 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-[#0284C7] transition-all duration-300" style={{ width: `${clamped}%` }} />
      </div>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{clamped.toFixed(0)}%</span>
    </div>
  );
}
