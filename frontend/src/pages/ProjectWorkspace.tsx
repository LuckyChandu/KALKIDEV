import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, inr, inrCompact, num, titleize } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { LoadingRows, Money, PageHeader, Progress, StatCard, StatusBadge } from "@/components/erp";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import BoqTab from "@/components/project/BoqTab";
import MbTab from "@/components/project/MbTab";
import BillingTab from "@/components/project/BillingTab";
import DocCenter from "@/components/DocCenter";
import TasksTab from "@/components/project/TasksTab";
import SubcontractTab from "@/components/project/SubcontractTab";
import StockTab from "@/components/project/StockTab";
import AccessTab from "@/components/project/AccessTab";
import ConsumptionCheck from "@/components/project/ConsumptionCheck";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Project, ProjectFinancials, BoqItem, Estimate, Voucher, RegisterTemplate, Register, AuditEntry } from "@/lib/types";

export interface ProjectBundle {
  project: Project;
  financials: ProjectFinancials;
  boq: BoqItem[];
  estimates: Estimate[];
}

function OverviewTab({ bundle }: { bundle: ProjectBundle }) {
  const { project: p, financials: f, boq } = bundle;
  const audit = useQuery({
    queryKey: ["project-audit", p.id],
    queryFn: () => apiGet<AuditEntry[]>(`/projects/${p.id}/audit?limit=12`),
  });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Contract Value" value={inrCompact(p.contract_value)} sub={`Approved cost ${inrCompact(p.approved_cost)}`} tone="slate" testid="ov-contract" />
        <StatCard label="Work Executed" value={inrCompact(f.executed_value)} sub={`Certified ${inrCompact(f.certified_value)}`} tone="emerald" testid="ov-executed" />
        <StatCard label="Receivable / Payable" value={`${inrCompact(f.receivable)} / ${inrCompact(f.payable)}`} sub={`Paid ${inrCompact(f.payments_out)}`} tone="amber" testid="ov-receivable" />
        <StatCard label="Progress" value={`${f.physical_pct}% / ${f.financial_pct}%`} sub="Physical / financial" tone="sky" testid="ov-progress" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border bg-white p-4" data-testid="ov-boq-summary">
          <h3 className="font-heading text-sm font-bold">BOQ progress</h3>
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Item</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Executed</TableHead><TableHead className="w-28">Progress</TableHead></TableRow></TableHeader>
            <TableBody>
              {boq.slice(0, 8).map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="max-w-64 truncate text-xs">{b.serial_no}. {b.description}</TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">{num(b.qty)} {b.unit}</TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">{num(b.executed_qty ?? 0)}</TableCell>
                  <TableCell><Progress pct={b.qty ? ((b.executed_qty ?? 0) / b.qty) * 100 : 0} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="rounded-lg border bg-white p-4" data-testid="ov-activity">
          <h3 className="font-heading text-sm font-bold">Recent project activity</h3>
          <ul className="mt-2 space-y-1.5">
            {(audit.data ?? []).map((a) => (
              <li key={a.id} className="border-b border-dashed pb-1.5 text-xs" data-testid="ov-activity-entry">
                <span className="font-medium">{titleize(a.action)}</span> — {a.summary}
                <span className="block text-[10px] text-muted-foreground">{a.user_name} · {fmtDate(a.ts)}</span>
              </li>
            ))}
            {!audit.isLoading && !audit.data?.length ? <li className="text-xs text-muted-foreground">No activity recorded yet.</li> : null}
          </ul>
        </div>
      </div>
    </div>
  );
}

function ProjectAccountingTab({ projectId, can }: { projectId: string; can: (p: string) => boolean }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ voucher_type: "payment", party: "", amount: "", mode: "bank", narration: "", date: new Date().toISOString().slice(0, 10) });
  const vouchers = useQuery({
    queryKey: ["vouchers", projectId],
    queryFn: () => apiGet<Voucher[]>(`/accounting/vouchers?project_id=${projectId}`),
  });
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {can("accounting:write") && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button data-testid="voucher-create-button" />}>New voucher</DialogTrigger>
            <DialogContent className="sm:max-w-md" data-testid="voucher-create-dialog">
              <DialogHeader><DialogTitle>New voucher</DialogTitle></DialogHeader>
              <VoucherForm projectId={projectId} onSaved={() => { setOpen(false); setForm({ ...form, amount: "" }); }} />
            </DialogContent>
          </Dialog>
        )}
      </div>
      <div className="rounded-lg border bg-white" data-testid="voucher-table">
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Voucher</TableHead><TableHead>Type</TableHead><TableHead>Date</TableHead><TableHead>Party</TableHead><TableHead>Narration</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
          <TableBody>
            {(vouchers.data ?? []).map((v) => (
              <TableRow key={v.id} data-testid={`voucher-row-${v.voucher_no}`}>
                <TableCell className="font-mono text-xs font-semibold">{v.voucher_no}</TableCell>
                <TableCell><StatusBadge status={v.voucher_type} /></TableCell>
                <TableCell className="text-xs">{fmtDate(v.date)}</TableCell>
                <TableCell className="text-xs">{v.party}</TableCell>
                <TableCell className="max-w-64 truncate text-xs text-muted-foreground">{v.narration}</TableCell>
                <TableCell className="text-right font-mono tabular-nums">{inr(v.amount)}</TableCell>
              </TableRow>
            ))}
            {!vouchers.isLoading && !vouchers.data?.length ? (
              <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No vouchers for this project yet.</TableCell></TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function VoucherForm({ projectId, onSaved }: { projectId: string; onSaved: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ voucher_type: "payment", party: "", amount: "", mode: "bank", narration: "", date: new Date().toISOString().slice(0, 10), head: "expense" });
  const createVoucher = useMutation({
    mutationFn: () => apiPost("/accounting/vouchers", { ...form, amount: Number(form.amount) || 0, project_id: projectId }),
    onSuccess: () => {
      toast.success("Voucher posted");
      qc.invalidateQueries({ queryKey: ["vouchers"] });
      qc.invalidateQueries({ queryKey: ["project", projectId] });
      onSaved();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Type</Label>
          <Select value={form.voucher_type} onValueChange={(v) => setForm({ ...form, voucher_type: v })}>
            <SelectTrigger data-testid="voucher-type-select"><SelectValue>{titleize(form.voucher_type)}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="payment">Payment</SelectItem><SelectItem value="receipt">Receipt</SelectItem>
              <SelectItem value="journal">Journal</SelectItem><SelectItem value="debit_note">Debit note</SelectItem><SelectItem value="credit_note">Credit note</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5"><Label>Date</Label><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} data-testid="voucher-date-input" /></div>
        <div className="space-y-1.5"><Label>Party</Label><Input value={form.party} onChange={(e) => setForm({ ...form, party: e.target.value })} data-testid="voucher-party-input" /></div>
        <div className="space-y-1.5"><Label>Amount (₹)</Label><Input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} data-testid="voucher-amount-input" /></div>
      </div>
      <div className="space-y-1.5"><Label>Narration</Label><Input value={form.narration} onChange={(e) => setForm({ ...form, narration: e.target.value })} data-testid="voucher-narration-input" /></div>
      <Button className="w-full" data-testid="voucher-submit" disabled={createVoucher.isPending || !form.party.trim() || !(Number(form.amount) > 0)} onClick={() => createVoucher.mutate()}>
        Post voucher
      </Button>
    </div>
  );
}

function ProjectRegistersTab({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Register | null>(null);
  const registers = useQuery({ queryKey: ["registers", projectId], queryFn: () => apiGet<Register[]>(`/registers?project_id=${projectId}`) });
  const templates = useQuery({ queryKey: ["register-templates"], queryFn: () => apiGet<RegisterTemplate[]>("/registers/templates"), enabled: open });
  const [type, setType] = useState("material_inward");
  const [name, setName] = useState("");
  const createRegister = useMutation({
    mutationFn: () => apiPost("/registers", { project_id: projectId, type, name }),
    onSuccess: () => {
      toast.success("Register created — open it from the cards below to add entries");
      setOpen(false);
      setName("");
      qc.invalidateQueries({ queryKey: ["registers"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button data-testid="register-create-button" />}>New register</DialogTrigger>
          <DialogContent className="sm:max-w-md" data-testid="register-create-dialog">
            <DialogHeader><DialogTitle>New register</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Template</Label>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger data-testid="register-template-select"><SelectValue>{templates.data?.find((t) => t.type === type)?.name ?? type}</SelectValue></SelectTrigger>
                  <SelectContent>{(templates.data ?? []).map((t) => <SelectItem key={t.type} value={t.type}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} data-testid="register-name-input" /></div>
              <Button className="w-full" data-testid="register-submit" disabled={createRegister.isPending} onClick={() => createRegister.mutate()}>Create register</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(registers.data ?? []).map((r) => (
          <button key={r.id} className="rounded-lg border bg-white p-4 text-left transition-colors hover:border-[#0284C7]"
            data-testid={`register-card-${r.type}`} onClick={() => setSelected(r)}>
            <p className="font-heading text-sm font-bold">{r.name}</p>
            <p className="mt-1 text-xs text-muted-foreground">{r.entries.length} entries</p>
          </button>
        ))}
        {!registers.isLoading && !registers.data?.length ? <p className="text-sm text-muted-foreground">No registers for this project yet — create one from a CPWD-style template.</p> : null}
      </div>
      <Dialog open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-3xl" data-testid="register-entries-dialog">
          <DialogHeader><DialogTitle>{selected?.name}</DialogTitle></DialogHeader>
          <RegisterEntries register={selected} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RegisterEntries({ register }: { register: Register | null }) {
  if (!register) return null;
  return (
    <div className="space-y-3">
      <div className="overflow-auto rounded-md border" data-testid="register-entries-table">
        <Table>
          <TableHeader>
            <TableRow className="bg-[#F1F5F9]">
              <TableHead>Date</TableHead>
              {register.columns.map((c) => <TableHead key={c.key}>{c.label}</TableHead>)}
              <TableHead>Recorded by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {register.entries.map((e) => (
              <TableRow key={e.id} data-testid="register-entry-row">
                <TableCell className="text-xs">{fmtDate(e.date)}</TableCell>
                {register.columns.map((c) => <TableCell key={c.key} className="text-xs font-mono tabular-nums">{String(e.values[c.key] ?? "—")}</TableCell>)}
                <TableCell className="text-xs">{e.created_by}</TableCell>
              </TableRow>
            ))}
            {!register.entries.length ? <TableRow><TableCell colSpan={register.columns.length + 2} className="py-6 text-center text-sm text-muted-foreground">No entries yet.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </div>
      <RegisterEntryForm registerId={register.id} columns={register.columns} />
    </div>
  );
}

function RegisterEntryForm({ registerId, columns }: { registerId: string; columns: { key: string; label: string; type: string }[] }) {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const saveEntry = useMutation({
    mutationFn: () => apiPost(`/registers/${registerId}/entries`, { date, values }),
    onSuccess: () => {
      toast.success("Entry saved");
      setValues({});
      qc.invalidateQueries({ queryKey: ["registers"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Add entry</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="space-y-1"><Label className="text-xs">Date</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="register-entry-date" /></div>
        {columns.map((c) => (
          <div key={c.key} className="space-y-1">
            <Label className="text-xs">{c.label}</Label>
            <Input type={c.type === "number" ? "number" : "text"} value={values[c.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [c.key]: e.target.value }))} data-testid={`register-entry-${c.key}`} />
          </div>
        ))}
      </div>
      <Button size="sm" data-testid="register-entry-submit" disabled={saveEntry.isPending} onClick={() => saveEntry.mutate()}>Save entry</Button>
    </div>
  );
}

export default function ProjectWorkspace() {
  const { id } = useParams<{ id: string }>();
  const can = useHasPermission();
  const bundle = useQuery({
    queryKey: ["project", id],
    queryFn: () => apiGet<ProjectBundle>(`/projects/${id}`),
    enabled: !!id,
  });

  if (bundle.isLoading) return <LoadingRows rows={8} />;
  if (bundle.isError || !bundle.data) {
    return <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">Project not found or not visible for your role.</p>;
  }
  const { project: p, financials: f, boq } = bundle.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${p.code} — ${p.name}`}
        subtitle={`${p.department ? `${p.department} dept · ` : ""}${p.client || "—"} · ${p.contractor || "—"} · Agreement ${p.agreement_no || "—"} · WO ${p.work_order_no || "—"}`}
        actions={<StatusBadge status={p.status} testid="project-status-badge" />}
      />
      <div className="grid grid-cols-2 gap-4 rounded-lg border bg-white p-4 text-xs sm:grid-cols-4" data-testid="project-facts">
        <div><p className="text-muted-foreground">Contract value</p><Money value={p.contract_value} className="text-sm font-bold" /></div>
        <div><p className="text-muted-foreground">Physical / financial</p><p className="font-mono text-sm font-bold">{f.physical_pct}% / {f.financial_pct}%</p></div>
        <div><p className="text-muted-foreground">Period</p><p className="text-sm font-semibold">{fmtDate(p.start_date)} → {fmtDate(p.completion_date)}</p></div>
        <div><p className="text-muted-foreground">AA / TS</p><p className="text-sm font-semibold">{p.admin_approval_no || "—"} / {p.tech_sanction_no || "—"}</p></div>
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="boq" data-testid="tab-boq">Estimates & BOQ</TabsTrigger>
          <TabsTrigger value="mb" data-testid="tab-mb">Measurement Book</TabsTrigger>
          <TabsTrigger value="contractor-bills" data-testid="tab-contractor-bills">Contractor Bills</TabsTrigger>
          <TabsTrigger value="client-bills" data-testid="tab-client-bills">Client Bills</TabsTrigger>
          <TabsTrigger value="documents" data-testid="tab-documents">Documents</TabsTrigger>
          <TabsTrigger value="accounting" data-testid="tab-accounting">Accounting</TabsTrigger>
          <TabsTrigger value="registers" data-testid="tab-registers">Registers</TabsTrigger>
          <TabsTrigger value="tasks" data-testid="tab-tasks">WBS & Tasks</TabsTrigger>
          {can("subcontract:read") ? <TabsTrigger value="subcontracts" data-testid="tab-subcontracts">Subcontractors</TabsTrigger> : null}
          {can("inventory:read") ? <TabsTrigger value="stock" data-testid="tab-stock">Stock</TabsTrigger> : null}
          {can("user:manage") ? <TabsTrigger value="access" data-testid="tab-access">Access</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="overview"><OverviewTab bundle={bundle.data} /></TabsContent>
        <TabsContent value="boq"><BoqTab projectId={p.id} department={p.department ?? ""} can={can} /></TabsContent>
        <TabsContent value="mb">{boq.length ? <MbTab projectId={p.id} boq={boq} can={can} /> : <p className="rounded-lg border bg-white p-6 text-sm text-muted-foreground">Approve an estimate first — the BOQ feeds the measurement book.</p>}</TabsContent>
        <TabsContent value="contractor-bills">{boq.length ? <BillingTab projectId={p.id} kind="contractor" can={can} /> : <p className="rounded-lg border bg-white p-6 text-sm text-muted-foreground">No BOQ yet — approve an estimate to enable billing.</p>}</TabsContent>
        <TabsContent value="client-bills">{boq.length ? <BillingTab projectId={p.id} kind="client" can={can} /> : <p className="rounded-lg border bg-white p-6 text-sm text-muted-foreground">No BOQ yet — approve an estimate to enable billing.</p>}</TabsContent>
        <TabsContent value="documents"><DocCenter projectId={p.id} /></TabsContent>
        <TabsContent value="accounting"><ProjectAccountingTab projectId={p.id} can={can} /></TabsContent>
        <TabsContent value="registers"><ProjectRegistersTab projectId={p.id} /></TabsContent>
        <TabsContent value="tasks"><TasksTab projectId={p.id} boq={boq} can={can} /></TabsContent>
        {can("subcontract:read") ? <TabsContent value="subcontracts"><SubcontractTab projectId={p.id} boq={boq} can={can} /></TabsContent> : null}
        {can("inventory:read") ? <TabsContent value="stock"><div className="space-y-6"><StockTab projectId={p.id} can={can} /><ConsumptionCheck projectId={p.id} boq={boq} can={can} /></div></TabsContent> : null}
        {can("user:manage") ? <TabsContent value="access"><AccessTab projectId={p.id} /></TabsContent> : null}
      </Tabs>
    </div>
  );
}
