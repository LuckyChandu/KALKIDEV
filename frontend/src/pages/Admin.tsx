import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { apiGet, apiPost, apiPatch, apiPut, apiUpload } from "@/lib/api";
import { fmtDate, titleize } from "@/lib/format";
import { LoadingRows, PageHeader } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { AuditEntry, Branding, DeletionToken, TaxConfig, UserOut } from "@/lib/types";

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
      <BrandingCard />
      <DeletionTokensCard />
      <TaxTab />
      <AuditTab />
    </div>
  );
}

function UsersTab() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "viewer", phone: "", department: "", designation: "" });
  const users = useQuery({ queryKey: ["users"], queryFn: () => apiGet<UserOut[]>("/users") });

  const create = useMutation({
    mutationFn: () => apiPost("/users", form),
    onSuccess: () => {
      toast.success("User created");
      setOpen(false);
      setForm({ name: "", email: "", password: "", role: "viewer", phone: "", department: "", designation: "" });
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
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>Department</Label><Input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} data-testid="user-dept-input" /></div>
                <div className="space-y-1.5"><Label>Designation</Label><Input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} data-testid="user-desig-input" /></div>
              </div>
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
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Department</TableHead><TableHead>Designation</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Toggle</TableHead></TableRow></TableHeader>
          <TableBody>
            {(users.data ?? []).map((u) => (
              <TableRow key={u.id} data-testid={`user-row-${u.email}`}>
                <TableCell className="text-xs font-medium">{u.name}</TableCell>
                <TableCell className="text-xs">{u.email}</TableCell>
                <TableCell><Input defaultValue={u.department} className="h-8 w-32 text-xs" data-testid={`user-dept-${u.email}`}
                  onBlur={(e) => e.target.value !== u.department && patch.mutate({ id: u.id, body: { department: e.target.value } })} /></TableCell>
                <TableCell><Input defaultValue={u.designation} className="h-8 w-36 text-xs" data-testid={`user-desig-${u.email}`}
                  onBlur={(e) => e.target.value !== u.designation && patch.mutate({ id: u.id, body: { designation: e.target.value } })} /></TableCell>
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

function BrandingCard() {
  const qc = useQueryClient();
  const branding = useQuery({ queryKey: ["branding"], queryFn: () => apiGet<Branding>("/config/branding") });
  const [form, setForm] = useState<{ org_name: string; department: string; address: string; footer_note: string; signatories: string } | null>(null);
  const [logoBust, setLogoBust] = useState(0);
  const f = form ?? (branding.data ? {
    org_name: branding.data.org_name, department: branding.data.department, address: branding.data.address,
    footer_note: branding.data.footer_note, signatories: branding.data.signatories.join(", "),
  } : null);

  const save = useMutation({
    mutationFn: () => apiPut<Branding>("/config/branding", { ...f!, signatories: f!.signatories.split(",").map((s) => s.trim()).filter(Boolean) }),
    onSuccess: () => { toast.success("Branding saved — every PDF report now uses it"); setForm(null); qc.invalidateQueries({ queryKey: ["branding"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const uploadLogo = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append("file", file); return apiUpload<Branding>("/config/branding/logo", fd); },
    onSuccess: () => { toast.success("Logo uploaded"); setLogoBust(Date.now()); qc.invalidateQueries({ queryKey: ["branding"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="rounded-lg border bg-white" data-testid="admin-branding">
      <div className="border-b px-4 py-3">
        <h3 className="font-heading text-sm font-bold">Report branding</h3>
        <p className="text-xs text-muted-foreground">Logo, header, address, footer and signature blocks printed on every PDF report.</p>
      </div>
      {!f ? <div className="p-4"><LoadingRows rows={3} /></div> : (
        <div className="grid gap-4 p-4 lg:grid-cols-[180px_1fr]">
          <div className="space-y-2">
            <div className="flex h-32 w-full items-center justify-center overflow-hidden rounded-md border bg-[#F8FAFC]" data-testid="branding-logo-preview">
              {branding.data?.has_logo ? <img src={`/api/config/branding/logo?v=${logoBust}`} alt="Department logo" className="max-h-28 object-contain" /> : <span className="text-xs text-muted-foreground">No logo</span>}
            </div>
            <Input type="file" accept="image/png,image/jpeg" data-testid="branding-logo-input" onChange={(e) => { const file = e.target.files?.[0]; if (file) uploadLogo.mutate(file); }} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>Organisation / department name</Label><Input value={f.org_name} onChange={(e) => setForm({ ...f, org_name: e.target.value })} data-testid="branding-org-input" /></div>
            <div className="space-y-1.5"><Label>Sub-heading (division / circle)</Label><Input value={f.department} onChange={(e) => setForm({ ...f, department: e.target.value })} data-testid="branding-dept-input" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Address line</Label><Input value={f.address} onChange={(e) => setForm({ ...f, address: e.target.value })} data-testid="branding-address-input" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Signature blocks (comma separated, max 6)</Label><Input value={f.signatories} onChange={(e) => setForm({ ...f, signatories: e.target.value })} data-testid="branding-signatories-input" placeholder="Junior Engineer, Assistant Engineer, Executive Engineer" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Footer note</Label><Input value={f.footer_note} onChange={(e) => setForm({ ...f, footer_note: e.target.value })} data-testid="branding-footer-input" /></div>
            <Button className="sm:col-span-2" disabled={save.isPending} onClick={() => save.mutate()} data-testid="branding-save-button">Save branding</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function DeletionTokensCard() {
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ["deletion-tokens"], queryFn: () => apiGet<DeletionToken[]>("/deletion-tokens") });
  const revoke = useMutation({
    mutationFn: (id: string) => apiPost<{ summary: string }>(`/deletion-tokens/${id}/revoke`),
    onSuccess: (r) => { toast.success(r.summary); qc.invalidateQueries({ queryKey: ["deletion-tokens"] }); qc.invalidateQueries({ queryKey: ["estimates"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="rounded-lg border bg-white" data-testid="admin-deletion-tokens">
      <div className="border-b px-4 py-3">
        <h3 className="font-heading text-sm font-bold">Estimate deletion tokens</h3>
        <p className="text-xs text-muted-foreground">Revoke an unused token, or roll back a deletion to restore the estimate.</p>
      </div>
      <Table>
        <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Token</TableHead><TableHead>Estimate</TableHead><TableHead>Status</TableHead><TableHead>Issued / used by</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>
          {(tokens.data ?? []).map((t) => (
            <TableRow key={t.id} data-testid={`deletion-token-row-${t.token}`}>
              <TableCell className="font-mono text-xs font-semibold">{t.token}</TableCell>
              <TableCell className="text-xs">{t.estimate_no}</TableCell>
              <TableCell><Badge variant="outline">{titleize(t.status)}</Badge></TableCell>
              <TableCell className="text-xs">{t.issued_by_name}{t.used_by_name ? ` / ${t.used_by_name}` : ""}</TableCell>
              <TableCell className="text-right">
                {t.status === "issued" && <Button size="xs" variant="outline" data-testid={`token-revoke-${t.token}`} onClick={() => revoke.mutate(t.id)}>Revoke</Button>}
                {t.status === "used" && <Button size="xs" variant="outline" data-testid={`token-rollback-${t.token}`} onClick={() => revoke.mutate(t.id)}>Roll back (restore)</Button>}
              </TableCell>
            </TableRow>
          ))}
          {!tokens.isLoading && !tokens.data?.length ? <TableRow><TableCell colSpan={5} className="py-6 text-center text-sm text-muted-foreground">No deletion tokens issued yet.</TableCell></TableRow> : null}
        </TableBody>
      </Table>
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
