import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { apiGet, apiPost, apiPatch } from "@/lib/api";
import { fmtDate, titleize } from "@/lib/format";
import { LoadingRows, PageHeader } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { AuditEntry, TaxConfig, UserOut } from "@/lib/types";

const ROLES: [string, string][] = [
  ["super_admin", "Super Administrator"], ["org_admin", "Organization Administrator"], ["project_manager", "Project Manager"],
  ["executive_engineer", "Executive Engineer"], ["assistant_engineer", "Assistant Engineer"], ["junior_engineer", "Junior Engineer"],
  ["quantity_surveyor", "Quantity Surveyor"], ["estimation_engineer", "Estimation Engineer"], ["billing_engineer", "Billing Engineer"],
  ["accountant", "Accountant"], ["contractor", "Contractor"], ["client_representative", "Client Representative"],
  ["auditor", "Auditor"], ["viewer", "Management Viewer"],
];

export default function Admin() {
  return (
    <div className="space-y-6">
      <PageHeader title="Administration" subtitle="Users & roles, statutory configuration with effective dates, and the immutable audit trail" />
      <UsersTab />
      <TaxTab />
      <AuditTab />
    </div>
  );
}

function UsersTab() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "viewer", phone: "" });
  const users = useQuery({ queryKey: ["users"], queryFn: () => apiGet<UserOut[]>("/users") });

  const create = useMutation({
    mutationFn: () => apiPost("/users", form),
    onSuccess: () => {
      toast.success("User created");
      setOpen(false);
      setForm({ name: "", email: "", password: "", role: "viewer", phone: "" });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => apiPatch(`/users/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.success("User updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="rounded-lg border bg-white" data-testid="admin-users">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h3 className="font-heading text-sm font-bold">Users & roles (14 roles)</h3>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button size="sm" data-testid="user-create-button" />}><Plus className="mr-1 h-3.5 w-3.5" /> Add user</DialogTrigger>
          <DialogContent className="sm:max-w-md" data-testid="user-create-dialog">
            <DialogHeader><DialogTitle>Add user</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5"><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="user-name-input" /></div>
              <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} data-testid="user-email-input" /></div>
              <div className="space-y-1.5"><Label>Password</Label><Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} data-testid="user-password-input" /></div>
              <div className="space-y-1.5">
                <Label>Role</Label>
                <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                  <SelectTrigger data-testid="user-role-select"><SelectValue>{ROLES.find((r) => r[0] === form.role)?.[1]}</SelectValue></SelectTrigger>
                  <SelectContent>{ROLES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <Button className="w-full" disabled={create.isPending} onClick={() => create.mutate()} data-testid="user-create-submit">
                {create.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null} Create user
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      {users.isLoading ? <div className="p-4"><LoadingRows rows={6} /></div> : (
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Toggle</TableHead></TableRow></TableHeader>
          <TableBody>
            {(users.data ?? []).map((u) => (
              <TableRow key={u.id} data-testid={`user-row-${u.email}`}>
                <TableCell className="text-xs font-medium">{u.name}</TableCell>
                <TableCell className="text-xs">{u.email}</TableCell>
                <TableCell>
                  <Select value={u.role} onValueChange={(v) => patch.mutate({ id: u.id, body: { role: v } })}>
                    <SelectTrigger size="sm" className="w-52" data-testid={`user-role-${u.email}`}><SelectValue>{u.role_label}</SelectValue></SelectTrigger>
                    <SelectContent>{ROLES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                </TableCell>
                <TableCell><Badge variant="outline" className={u.active ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}>{u.active ? "Active" : "Disabled"}</Badge></TableCell>
                <TableCell className="text-right">
                  <Button size="xs" variant="outline" data-testid={`user-toggle-${u.email}`} onClick={() => patch.mutate({ id: u.id, body: { active: !u.active } })}>
                    {u.active ? "Disable" : "Enable"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function TaxTab() {
  const qc = useQueryClient();
  const taxes = useQuery({ queryKey: ["tax-config"], queryFn: () => apiGet<TaxConfig[]>("/config/tax") });
  const patch = useMutation({
    mutationFn: ({ key, rate_pct }: { key: string; rate_pct: number }) => apiPatch(`/config/tax/${key}`, { rate_pct }),
    onSuccess: () => {
      toast.success("Statutory rate updated — new bills use it immediately");
      qc.invalidateQueries({ queryKey: ["tax-config"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="rounded-lg border bg-white" data-testid="admin-tax">
      <div className="border-b px-4 py-3">
        <h3 className="font-heading text-sm font-bold">Statutory configuration</h3>
        <p className="text-xs text-muted-foreground">Rates are never hardcoded in calculations — bills read the effective config at save time.</p>
      </div>
      <Table>
        <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Levy</TableHead><TableHead>Key</TableHead><TableHead className="text-right">Rate %</TableHead><TableHead>Effective from</TableHead><TableHead>Source</TableHead></TableRow></TableHeader>
        <TableBody>
          {(taxes.data ?? []).map((t) => (
            <TableRow key={t.id} data-testid={`tax-row-${t.key}`}>
              <TableCell className="text-xs font-medium">{t.label}</TableCell>
              <TableCell className="font-mono text-xs">{t.key}</TableCell>
              <TableCell className="text-right">
                <Input className="w-24 text-right" type="number" defaultValue={t.rate_pct} data-testid={`tax-rate-${t.key}`}
                  onBlur={(e) => { const v = Number(e.target.value); if (v !== t.rate_pct) patch.mutate({ key: t.key, rate_pct: v }); }} />
              </TableCell>
              <TableCell className="text-xs">{t.effective_from}</TableCell>
              <TableCell className="max-w-64 truncate text-xs text-muted-foreground">{t.source}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function AuditTab() {
  const audit = useQuery({ queryKey: ["audit"], queryFn: () => apiGet<AuditEntry[]>("/audit?limit=100") });
  return (
    <div className="rounded-lg border bg-white" data-testid="admin-audit">
      <div className="border-b px-4 py-3"><h3 className="font-heading text-sm font-bold">Audit trail</h3></div>
      {audit.isLoading ? <div className="p-4"><LoadingRows rows={6} /></div> : (
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>When</TableHead><TableHead>User</TableHead><TableHead>Action</TableHead><TableHead>Entity</TableHead><TableHead>Summary</TableHead></TableRow></TableHeader>
          <TableBody>
            {(audit.data ?? []).map((a) => (
              <TableRow key={a.id} data-testid="audit-row">
                <TableCell className="whitespace-nowrap text-xs">{fmtDate(a.ts)} {new Date(a.ts).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</TableCell>
                <TableCell className="text-xs">{a.user_name || "system"}</TableCell>
                <TableCell><Badge variant="outline">{titleize(a.action)}</Badge></TableCell>
                <TableCell className="font-mono text-xs">{a.entity}</TableCell>
                <TableCell className="max-w-96 text-xs">{a.summary}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
