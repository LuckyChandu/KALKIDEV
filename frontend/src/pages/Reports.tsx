import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { apiGet } from "@/lib/api";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/erp";
import type { ProjectRow } from "@/lib/types";

const REPORTS = [
  { key: "boq", label: "Bill of Quantities (BOQ)", desc: "Item-wise BOQ with executed quantities" },
  { key: "project-cost", label: "Project Cost Report", desc: "Executed, certified, paid, receivable, progress" },
  { key: "deviation", label: "Deviation Statement", desc: "Estimated vs executed vs certified quantities" },
];

export default function Reports() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => apiGet<ProjectRow[]>("/projects") });
  const [projectId, setProjectId] = useState("");

  const current = projects.data?.find((p) => p.project.id === projectId);

  return (
    <div className="space-y-4">
      <PageHeader title="Reports & Exports" subtitle="Print-ready PDF and Excel downloads. Estimate, MB sheet and bill exports also live inside each project tab." />
      <div className="max-w-md space-y-1.5">
        <Label>Project</Label>
        <Select value={projectId} onValueChange={setProjectId}>
          <SelectTrigger data-testid="reports-project-select"><SelectValue>{current ? `${current.project.code} — ${current.project.name}` : "Select a project"}</SelectValue></SelectTrigger>
          <SelectContent>
            {projects.data?.map(({ project }) => <SelectItem key={project.id} value={project.id}>{project.code} — {project.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((r) => (
          <div key={r.key} className="rounded-lg border bg-white p-4" data-testid={`report-card-${r.key}`}>
            <h3 className="font-heading text-sm font-bold">{r.label}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{r.desc}</p>
            <div className="mt-3 flex gap-2">
              <a className={buttonVariants({ variant: "outline", size: "sm" })}
                href={projectId ? `/api/reports/${r.key}/${projectId}?format=pdf` : "#"}
                target="_blank" rel="noreferrer" aria-disabled={!projectId} data-testid={`report-pdf-${r.key}`}>
                <FileDown className="mr-1 h-3.5 w-3.5" /> PDF
              </a>
              <a className={buttonVariants({ variant: "outline", size: "sm" })}
                href={projectId ? `/api/reports/${r.key}/${projectId}?format=xlsx` : "#"}
                target="_blank" rel="noreferrer" aria-disabled={!projectId} data-testid={`report-xlsx-${r.key}`}>
                <FileSpreadsheet className="mr-1 h-3.5 w-3.5" /> Excel
              </a>
            </div>
          </div>
        ))}
      </div>
      {!projectId ? <p className="text-xs text-muted-foreground">Pick a project to enable downloads.</p> : null}
    </div>
  );
}
