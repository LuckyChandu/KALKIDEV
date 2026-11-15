import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, History, Plus } from "lucide-react";
import { apiGet, apiPatch, apiPost } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useMe } from "@/lib/session";
import { LoadingRows, Progress, StatCard, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import TaskGantt from "@/components/project/TaskGantt";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BoqItem, DirectoryUser, WbsTask } from "@/lib/types";

const PRIORITIES = ["low", "medium", "high", "critical"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const STATUSES = [
  { value: "todo", label: "To do" }, { value: "in_progress", label: "In progress" },
  { value: "blocked", label: "Blocked" }, { value: "done", label: "Done" },
];
const EMPTY = { title: "", description: "", parent_id: "", assignee_id: "", start_date: "", due_date: "", priority: "medium", boq_item_id: "" };

export default function TasksTab({ projectId, boq, can }: { projectId: string; boq: BoqItem[]; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [filter, setFilter] = useState("all");
  const [historyOf, setHistoryOf] = useState<WbsTask | null>(null);
  const [view, setView] = useState<"table" | "timeline">("table");
  const tasks = useQuery({ queryKey: ["tasks", projectId], queryFn: () => apiGet<WbsTask[]>(`/projects/${projectId}/tasks`) });
  const people = useQuery({ queryKey: ["directory"], queryFn: () => apiGet<DirectoryUser[]>("/directory/users") });
  const planner = can("task:write");

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const create = useMutation({
    mutationFn: () => apiPost(`/projects/${projectId}/tasks`, form),
    onSuccess: () => { toast.success("Task added to WBS"); setOpen(false); setForm(EMPTY); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => apiPatch(`/tasks/${id}`, body),
    onSuccess: () => { toast.success("Task updated"); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = tasks.data ?? [];
  const shown = rows.filter((t) => filter === "all" || (filter === "overdue" ? t.overdue : filter === "mine" ? t.assignee_id === me?.id : t.status === filter));
  const overdue = rows.filter((t) => t.overdue).length;
  const done = rows.filter((t) => t.status === "done").length;
  const peopleOpts = [{ value: "", label: "Unassigned" }, ...(people.data ?? []).map((u) => ({ value: u.id, label: `${u.name} · ${u.designation || u.role_label}` }))];

  return (
    <div className="space-y-4" data-testid="tasks-tab">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="WBS items" value={String(rows.length)} testid="tasks-stat-total" />
        <StatCard label="Completed" value={`${done}`} sub={rows.length ? `${Math.round((done / rows.length) * 100)}%` : "—"} tone="emerald" testid="tasks-stat-done" />
        <StatCard label="In progress" value={String(rows.filter((t) => t.status === "in_progress").length)} tone="sky" testid="tasks-stat-progress" />
        <StatCard label="Overdue" value={String(overdue)} tone="amber" testid="tasks-stat-overdue" />
      </div>

      <div className="rounded-lg border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h3 className="font-heading text-sm font-bold">Work breakdown structure</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border p-0.5" data-testid="tasks-view-toggle">
              {(["table", "timeline"] as const).map((v) => (
                <button key={v} type="button" onClick={() => setView(v)} data-testid={`tasks-view-${v}`}
                  className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors duration-150 ${view === v ? "bg-[#0B132B] text-white" : "text-muted-foreground hover:bg-slate-100"}`}>{v}</button>
              ))}
            </div>
            <Pick value={filter} onChange={setFilter} testid="tasks-filter" className="w-40"
              options={[{ value: "all", label: "All tasks" }, { value: "overdue", label: "Overdue only" }, { value: "mine", label: "Assigned to me" }, ...STATUSES]} />
            {planner ? (
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger render={<Button size="sm" data-testid="task-create-button" />}><Plus className="mr-1 h-3.5 w-3.5" /> Add task</DialogTrigger>
                <DialogContent className="sm:max-w-lg" data-testid="task-create-dialog">
                  <DialogHeader><DialogTitle>New WBS item / task</DialogTitle></DialogHeader>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2"><Field label="Title" value={form.title} onChange={(v) => setForm({ ...form, title: v })} testid="task-title-input" /></div>
                    <div className="col-span-2"><Field label="Description" value={form.description} onChange={(v) => setForm({ ...form, description: v })} testid="task-desc-input" /></div>
                    <Pick label="Parent WBS" value={form.parent_id} onChange={(v) => setForm({ ...form, parent_id: v })} testid="task-parent-select"
                      options={[{ value: "", label: "Top level" }, ...rows.map((t) => ({ value: t.id, label: `${t.wbs_code} ${t.title}` }))]} />
                    <Pick label="Assignee" value={form.assignee_id} onChange={(v) => setForm({ ...form, assignee_id: v })} testid="task-assignee-select" options={peopleOpts} />
                    <Field label="Start date" type="date" value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} testid="task-start-input" />
                    <Field label="Due date" type="date" value={form.due_date} onChange={(v) => setForm({ ...form, due_date: v })} testid="task-due-input" />
                    <Pick label="Priority" value={form.priority} onChange={(v) => setForm({ ...form, priority: v })} testid="task-priority-select" options={PRIORITIES} />
                    <Pick label="Linked BOQ item" value={form.boq_item_id} onChange={(v) => setForm({ ...form, boq_item_id: v })} testid="task-boq-select"
                      options={[{ value: "", label: "None" }, ...boq.map((b) => ({ value: b.id, label: `${b.serial_no}. ${b.description.slice(0, 40)}` }))]} />
                    <Button className="col-span-2" disabled={create.isPending || !form.title.trim()} onClick={() => create.mutate()} data-testid="task-create-submit">Create task</Button>
                  </div>
                </DialogContent>
              </Dialog>
            ) : null}
          </div>
        </div>
        {tasks.isLoading ? <div className="p-4"><LoadingRows /></div> : view === "timeline" ? <TaskGantt tasks={shown} /> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F1F5F9]">
                  <TableHead className="w-16">WBS</TableHead><TableHead className="min-w-56">Task</TableHead><TableHead>Assignee</TableHead>
                  <TableHead>Due</TableHead><TableHead>Priority</TableHead><TableHead className="w-36">Status</TableHead><TableHead className="w-32">Progress</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((t) => {
                  const mayEdit = planner || t.assignee_id === me?.id;
                  return (
                    <TableRow key={t.id} data-testid={`task-row-${t.wbs_code}`} className={t.overdue ? "bg-red-50/40" : undefined}>
                      <TableCell className="font-mono text-xs font-semibold">{t.wbs_code}</TableCell>
                      <TableCell className="whitespace-normal text-xs" style={{ paddingLeft: `${(t.level - 1) * 16 + 8}px` }}>
                        <p className="font-medium">{t.title}</p>
                        {t.boq_label ? <p className="text-[11px] text-muted-foreground">BOQ {t.boq_label}</p> : null}
                      </TableCell>
                      <TableCell className="text-xs">{t.assignee_name || <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {fmtDate(t.due_date)}
                        {t.overdue ? <span className="ml-1.5 inline-flex items-center gap-0.5 font-semibold text-red-600" data-testid={`task-overdue-${t.wbs_code}`}><AlertTriangle className="h-3 w-3" />{t.days_overdue}d</span> : null}
                      </TableCell>
                      <TableCell>
                        {planner ? <Pick value={t.priority} onChange={(v) => patch.mutate({ id: t.id, body: { priority: v } })} testid={`task-priority-${t.wbs_code}`} options={PRIORITIES} className="w-28" />
                          : <StatusBadge status={t.priority} />}
                      </TableCell>
                      <TableCell>
                        {mayEdit ? <Pick value={t.status} onChange={(v) => patch.mutate({ id: t.id, body: { status: v } })} testid={`task-status-${t.wbs_code}`} options={STATUSES} className="w-32" />
                          : <StatusBadge status={t.status} />}
                      </TableCell>
                      <TableCell>
                        {mayEdit && t.status !== "done" ? (
                          <input type="range" min={0} max={100} step={10} defaultValue={t.progress} className="w-24 accent-[#0284C7]" data-testid={`task-progress-${t.wbs_code}`}
                            onMouseUp={(e) => patch.mutate({ id: t.id, body: { progress: Number((e.target as HTMLInputElement).value) } })}
                            onTouchEnd={(e) => patch.mutate({ id: t.id, body: { progress: Number((e.target as HTMLInputElement).value) } })} />
                        ) : null}
                        <Progress pct={t.progress} />
                      </TableCell>
                      <TableCell><Button size="xs" variant="ghost" onClick={() => setHistoryOf(t)} data-testid={`task-history-${t.wbs_code}`}><History className="h-3.5 w-3.5" /></Button></TableCell>
                    </TableRow>
                  );
                })}
                {!shown.length ? <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">No tasks match this view.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <Dialog open={!!historyOf} onOpenChange={(o) => !o && setHistoryOf(null)}>
        <DialogContent className="sm:max-w-lg" data-testid="task-history-dialog">
          <DialogHeader><DialogTitle>History — WBS {historyOf?.wbs_code} {historyOf?.title}</DialogTitle></DialogHeader>
          <ol className="max-h-80 space-y-2 overflow-y-auto text-xs">
            {[...(historyOf?.history ?? [])].reverse().map((h, i) => (
              <li key={i} className="rounded-md border bg-slate-50 px-3 py-2"><p className="font-semibold">{h.by} · {fmtDate(h.ts)}</p><p className="text-muted-foreground">{h.change}</p></li>
            ))}
          </ol>
        </DialogContent>
      </Dialog>
    </div>
  );
}
