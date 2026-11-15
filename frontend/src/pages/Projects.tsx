import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { Empty, LoadingRows, PageHeader, Progress, StatusBadge } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MasterRecord, ProjectRow, UserOut } from "@/lib/types";

const EMPTY_FORM = {
  name: "", department: "", client: "", contractor: "", agreement_no: "", work_order_no: "",
  admin_approval_no: "", tech_sanction_no: "", location: "", description: "",
  approved_cost: "", contract_value: "", start_date: "", completion_date: "",
};

export default function Projects() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const can = useHasPermission();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [contractorId, setContractorId] = useState("");
  const [clientId, setClientId] = useState("");

  const rows = useQuery({ queryKey: ["projects"], queryFn: () => apiGet<ProjectRow[]>("/projects") });
  const contractors = useQuery({ queryKey: ["contractors"], queryFn: () => apiGet<UserOut[]>("/users/contractors"), enabled: can("project:write") });
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => apiGet<UserOut[]>("/users/clients"), enabled: can("project:write") });
  const departments = useQuery({ queryKey: ["master", "department"], queryFn: () => apiGet<MasterRecord[]>("/master?type=department&active_only=true"), enabled: can("project:write") });

  const create = useMutation({
    mutationFn: () =>
      apiPost("/projects", {
        ...form,
        approved_cost: Number(form.approved_cost) || 0,
        contract_value: Number(form.contract_value) || 0,
        contractor_user_id: contractorId,
        client_user_id: clientId,
      }),
    onSuccess: () => {
      toast.success("Project created");
      setOpen(false);
      setForm({ ...EMPTY_FORM });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Projects"
        subtitle="Every estimate, measurement, bill and rupee flows from the project record"
        actions={can("project:write") && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button data-testid="project-create-button" />}>
              <Plus className="mr-1.5 h-4 w-4" /> New project
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-2xl" data-testid="project-create-dialog">
              <DialogHeader><DialogTitle>Create project</DialogTitle></DialogHeader>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="p-name">Project name *</Label>
                  <Input id="p-name" value={form.name} onChange={set("name")} data-testid="project-name-input" placeholder="e.g. Residential Tower — Whitefield Phase 3" />
                </div>
                <div className="space-y-1.5">
                  <Label>Department (filters SOR items in estimates)</Label>
                  <Select value={form.department || "none"} onValueChange={(v) => setForm((f) => ({ ...f, department: v === "none" ? "" : v }))}>
                    <SelectTrigger data-testid="project-department-select"><SelectValue>{form.department || "All departments"}</SelectValue></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">All departments</SelectItem>
                      {departments.data?.map((d) => <SelectItem key={d.id} value={d.name}>{d.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Client / Department</Label>
                  <Input value={form.client} onChange={set("client")} data-testid="project-client-input" />
                </div>
                <div className="space-y-1.5">
                  <Label>Client representative login</Label>
                  <Select value={clientId || "none"} onValueChange={setClientId}>
                    <SelectTrigger data-testid="project-client-select"><SelectValue>{clients.data?.find((c) => c.id === clientId)?.name ?? "None"}</SelectValue></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {clients.data?.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Contractor</Label>
                  <Input value={form.contractor} onChange={set("contractor")} data-testid="project-contractor-input" />
                </div>
                <div className="space-y-1.5">
                  <Label>Contractor login</Label>
                  <Select value={contractorId || "none"} onValueChange={setContractorId}>
                    <SelectTrigger data-testid="project-contractor-select"><SelectValue>{contractors.data?.find((c) => c.id === contractorId)?.name ?? "None"}</SelectValue></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {contractors.data?.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5"><Label>Agreement No.</Label><Input value={form.agreement_no} onChange={set("agreement_no")} data-testid="project-agreement-input" /></div>
                <div className="space-y-1.5"><Label>Work order No.</Label><Input value={form.work_order_no} onChange={set("work_order_no")} data-testid="project-wo-input" /></div>
                <div className="space-y-1.5"><Label>Administrative approval</Label><Input value={form.admin_approval_no} onChange={set("admin_approval_no")} data-testid="project-aa-input" /></div>
                <div className="space-y-1.5"><Label>Technical sanction</Label><Input value={form.tech_sanction_no} onChange={set("tech_sanction_no")} data-testid="project-ts-input" /></div>
                <div className="space-y-1.5"><Label>Location</Label><Input value={form.location} onChange={set("location")} data-testid="project-location-input" /></div>
                <div className="space-y-1.5"><Label>Contract value (₹)</Label><Input type="number" value={form.contract_value} onChange={set("contract_value")} data-testid="project-value-input" /></div>
                <div className="space-y-1.5"><Label>Start date</Label><Input type="date" value={form.start_date} onChange={set("start_date")} data-testid="project-start-input" /></div>
                <div className="space-y-1.5"><Label>Completion date</Label><Input type="date" value={form.completion_date} onChange={set("completion_date")} data-testid="project-end-input" /></div>
                <div className="space-y-1.5 sm:col-span-2"><Label>Description</Label><Input value={form.description} onChange={set("description")} data-testid="project-desc-input" /></div>
                <Button className="sm:col-span-2" disabled={!form.name.trim() || create.isPending} onClick={() => create.mutate()} data-testid="project-submit">
                  {create.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />} Create project
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
      />

      {rows.isLoading ? <LoadingRows rows={6} /> : rows.data && rows.data.length ? (
        <div className="rounded-lg border bg-white" data-testid="projects-list-table">
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>Project</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Contract Value</TableHead>
                <TableHead className="w-44">Physical / Financial</TableHead>
                <TableHead className="text-right">Receivable / Payable</TableHead>
                <TableHead>Completion</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.data.map(({ project: p, financials: f }) => (
                <TableRow key={p.id} className="cursor-pointer hover:bg-slate-50" data-testid={`project-row-${p.code}`}
                  onClick={() => navigate(`/projects/${p.id}`)}>
                  <TableCell>
                    <Link to={`/projects/${p.id}`} className="font-medium text-[#0284C7] hover:underline" onClick={(e) => e.stopPropagation()} data-testid={`project-link-${p.code}`}>
                      {p.code} — {p.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{p.client} · {p.contractor} · Agmt {p.agreement_no || "—"}</p>
                  </TableCell>
                  <TableCell><StatusBadge status={p.status} /></TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(p.contract_value, false)}</TableCell>
                  <TableCell>
                    <div className="space-y-1"><Progress pct={f.physical_pct} /><Progress pct={f.financial_pct} /></div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">{inr(f.receivable, false)} / {inr(f.payable, false)}</TableCell>
                  <TableCell className="text-xs">{fmtDate(p.completion_date)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty label="No projects yet" hint="Create the first project to start estimates, measurement books and billing." />
      )}
    </div>
  );
}
