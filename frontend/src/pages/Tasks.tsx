import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { apiGet } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { LoadingRows, PageHeader, Progress, StatusBadge } from "@/components/erp";
import { Pick } from "@/components/Pick";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Project, WbsTask } from "@/lib/types";

export default function Tasks() {
  const [view, setView] = useState("mine");
  const qs = view === "mine" ? "mine=true" : view === "overdue" ? "overdue=true" : view === "my-overdue" ? "mine=true&overdue=true" : "";
  const tasks = useQuery({ queryKey: ["tasks", "all", view], queryFn: () => apiGet<WbsTask[]>(`/tasks?${qs}`) });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => apiGet<{ project: Project }[]>("/projects") });
  const pname = (id: string) => projects.data?.find((p) => p.project.id === id)?.project.code ?? "—";
  return (
    <div className="space-y-6">
      <PageHeader title="Tasks & follow-ups" subtitle="WBS tasks across your projects — deadlines, priorities and overdue items."
        actions={<Pick value={view} onChange={setView} testid="tasks-view-select" className="w-48"
          options={[{ value: "mine", label: "Assigned to me" }, { value: "my-overdue", label: "My overdue" }, { value: "overdue", label: "All overdue" }, { value: "all", label: "All tasks" }]} />} />
      <div className="overflow-x-auto rounded-lg border bg-white">
        {tasks.isLoading ? <div className="p-4"><LoadingRows /></div> : (
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Project</TableHead><TableHead>WBS</TableHead><TableHead className="min-w-56">Task</TableHead><TableHead>Assignee</TableHead><TableHead>Due</TableHead><TableHead>Priority</TableHead><TableHead>Status</TableHead><TableHead className="w-32">Progress</TableHead></TableRow></TableHeader>
            <TableBody>
              {(tasks.data ?? []).map((t) => (
                <TableRow key={t.id} data-testid={`all-task-row-${t.id}`} className={t.overdue ? "bg-red-50/40" : undefined}>
                  <TableCell className="text-xs"><Link className="font-mono font-semibold text-[#0284C7] hover:underline" to={`/projects/${t.project_id}`}>{pname(t.project_id)}</Link></TableCell>
                  <TableCell className="font-mono text-xs">{t.wbs_code}</TableCell>
                  <TableCell className="whitespace-normal text-xs font-medium">{t.title}</TableCell>
                  <TableCell className="text-xs">{t.assignee_name || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{fmtDate(t.due_date)}{t.overdue ? <span className="ml-1.5 inline-flex items-center gap-0.5 font-semibold text-red-600"><AlertTriangle className="h-3 w-3" />{t.days_overdue}d</span> : null}</TableCell>
                  <TableCell><StatusBadge status={t.priority} /></TableCell>
                  <TableCell><StatusBadge status={t.status} /></TableCell>
                  <TableCell><Progress pct={t.progress} /></TableCell>
                </TableRow>
              ))}
              {!tasks.data?.length ? <TableRow><TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground" data-testid="tasks-empty">Nothing here — no tasks in this view.</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
