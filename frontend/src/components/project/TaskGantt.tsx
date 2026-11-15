import { useMemo } from "react";
import { AlertTriangle, Layers } from "lucide-react";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { WbsTask } from "@/lib/types";

const DAY = 86_400_000;
const parse = (s: string) => new Date(`${s}T00:00:00`).getTime();

const BAR: Record<string, string> = {
  done: "bg-emerald-500",
  in_progress: "bg-[#0284C7]",
  blocked: "bg-slate-500",
  todo: "bg-slate-300",
};

/** Timeline of WBS tasks: bar = start→due, inner fill = progress, red = overdue (with a hatched
 *  "slip" segment from due date to today), amber ring = overlaps another task of the same assignee. */
export default function TaskGantt({ tasks }: { tasks: WbsTask[] }) {
  const today = new Date(new Date().toDateString()).getTime();
  const { rows, min, span, months, overlaps } = useMemo(() => {
    const dated = tasks.filter((t) => t.start_date || t.due_date).map((t) => {
      const start = parse(t.start_date || t.due_date);
      const end = Math.max(parse(t.due_date || t.start_date), start);
      return { t, start, end };
    });
    const lo = Math.min(today, ...dated.map((d) => d.start)) - 3 * DAY;
    const hi = Math.max(today, ...dated.map((d) => d.end)) + 5 * DAY;
    const ov = new Set<string>();
    for (const a of dated) for (const b of dated) {
      if (a.t.id < b.t.id && a.t.assignee_id && a.t.assignee_id === b.t.assignee_id && a.t.status !== "done" && b.t.status !== "done"
        && a.start <= b.end && b.start <= a.end) { ov.add(a.t.id); ov.add(b.t.id); }
    }
    const ms: { label: string; left: number }[] = [];
    const c = new Date(lo); c.setDate(1); c.setMonth(c.getMonth() + 1);
    const totalMonths = (hi - lo) / (30 * DAY);
    const step = totalMonths > 48 ? 6 : totalMonths > 24 ? 3 : 1; // keep labels readable on long programmes
    while (c.getTime() < hi) { ms.push({ label: c.toLocaleDateString("en-IN", { month: "short", year: "2-digit" }), left: c.getTime() }); c.setMonth(c.getMonth() + step); }
    return { rows: dated, min: lo, span: hi - lo, months: ms, overlaps: ov };
  }, [tasks, today]);

  const pct = (ms: number) => `${((ms - min) / span) * 100}%`;
  const undated = tasks.length - rows.length;

  if (!rows.length) return <p className="p-6 text-center text-sm text-muted-foreground">Add start or due dates to tasks to see them on the timeline.</p>;

  return (
    <div className="space-y-2 p-4" data-testid="task-gantt">
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-sm bg-[#0284C7]" /> In progress</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-sm bg-emerald-500" /> Done</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-sm bg-slate-300" /> To do</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-sm bg-red-500" /> Overdue / slip to today</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-sm ring-2 ring-amber-400" /> Assignee overlap</span>
        <span className="flex items-center gap-1"><span className="h-3 w-0.5 bg-red-600" /> Today</span>
        {overlaps.size ? <span className="flex items-center gap-1 font-semibold text-amber-700" data-testid="gantt-overlap-count"><Layers className="h-3 w-3" />{overlaps.size} overlapping tasks</span> : null}
      </div>
      <div className="overflow-x-auto">
        <div style={{ minWidth: `${Math.max(760, 224 + (span / (30 * DAY)) * 28)}px` }}>
          <div className="relative ml-56 h-6 border-b text-[10px] text-muted-foreground">
            {months.map((m) => <span key={m.left} className="absolute top-1 border-l pl-1" style={{ left: pct(m.left) }}>{m.label}</span>)}
          </div>
          {rows.map(({ t, start, end }) => {
            const slipEnd = t.overdue ? today : end;
            return (
              <div key={t.id} className="group flex items-center border-b border-slate-100 py-1.5" data-testid={`gantt-row-${t.wbs_code}`}>
                <div className="w-56 shrink-0 truncate pr-2 text-xs" style={{ paddingLeft: `${(t.level - 1) * 12}px` }} title={t.title}>
                  <span className="font-mono font-semibold">{t.wbs_code}</span> {t.title}
                </div>
                <div className="relative h-6 flex-1">
                  {months.map((m) => <span key={m.left} className="absolute inset-y-0 border-l border-dashed border-slate-100" style={{ left: pct(m.left) }} />)}
                  <span className="absolute inset-y-[-6px] z-10 w-0.5 bg-red-600" style={{ left: pct(today) }} />
                  <div
                    className={cn("absolute top-1 h-4 overflow-hidden rounded-sm bg-slate-200 transition-[filter] duration-150 group-hover:brightness-95",
                      overlaps.has(t.id) && "ring-2 ring-amber-400", t.overdue && "bg-red-100")}
                    style={{ left: pct(start), width: `max(6px, ${((end - start + DAY) / span) * 100}%)` }}
                    title={`${t.title}\n${fmtDate(t.start_date)} → ${fmtDate(t.due_date)} · ${t.progress}% · ${t.assignee_name || "Unassigned"}${t.overdue ? ` · ${t.days_overdue} days overdue` : ""}`}
                    data-testid={`gantt-bar-${t.wbs_code}`}
                  >
                    <div className={cn("h-full", t.overdue ? "bg-red-500" : BAR[t.status])} style={{ width: `${t.status === "done" ? 100 : Math.max(t.progress, t.status === "todo" ? 100 : 0)}%`, opacity: t.status === "todo" && !t.overdue ? 0.6 : 1 }} />
                  </div>
                  {t.overdue ? (
                    <div className="absolute top-1 h-4 rounded-r-sm bg-[repeating-linear-gradient(45deg,#fecaca_0,#fecaca_4px,#f87171_4px,#f87171_8px)]"
                      style={{ left: pct(end + DAY), width: `${((slipEnd - end) / span) * 100}%` }} data-testid={`gantt-slip-${t.wbs_code}`} />
                  ) : null}
                  <span className="absolute top-1 whitespace-nowrap pl-1.5 text-[10px] text-muted-foreground" style={{ left: pct(Math.max(slipEnd, end) + DAY) }}>
                    {t.assignee_name ? t.assignee_name.split(" ")[0] : ""}{t.overdue ? <span className="ml-1 inline-flex items-center gap-0.5 font-semibold text-red-600"><AlertTriangle className="h-3 w-3" />{t.days_overdue}d late</span> : null}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {undated ? <p className="text-[11px] text-muted-foreground">{undated} task{undated > 1 ? "s" : ""} without dates not shown.</p> : null}
    </div>
  );
}
