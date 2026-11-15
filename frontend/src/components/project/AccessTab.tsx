import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DirectoryUser, MasterRecord, ProjectAccessGrant } from "@/lib/types";

const ROLE_OPTS = [
  "project_manager", "executive_engineer", "assistant_engineer", "junior_engineer", "quantity_surveyor",
  "estimation_engineer", "billing_engineer", "accountant", "auditor", "viewer",
].map((r) => ({ value: r, label: r.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) }));

export default function AccessTab({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ scope_type: "department", scope_value: "", access: "read" });
  const grants = useQuery({ queryKey: ["project-access", projectId], queryFn: () => apiGet<ProjectAccessGrant[]>(`/projects/${projectId}/access`) });
  const people = useQuery({ queryKey: ["directory"], queryFn: () => apiGet<DirectoryUser[]>("/directory/users") });
  const depts = useQuery({ queryKey: ["master", "department"], queryFn: () => apiGet<MasterRecord[]>("/master?type=department&active_only=true") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["project-access", projectId] });
  const grant = useMutation({
    mutationFn: () => apiPost(`/projects/${projectId}/access`, form),
    onSuccess: () => { toast.success("Access granted"); setForm({ ...form, scope_value: "" }); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => apiPost(`/project-access/${id}/revoke`),
    onSuccess: () => { toast.success("Access revoked"); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const deptNames = Array.from(new Set([...(depts.data ?? []).map((d) => d.name), ...(people.data ?? []).map((u) => u.department).filter(Boolean)]));
  const desigs = Array.from(new Set((people.data ?? []).map((u) => u.designation).filter(Boolean)));
  const valueOpts = form.scope_type === "user" ? (people.data ?? []).map((u) => ({ value: u.id, label: `${u.name} · ${u.designation || u.role_label}` }))
    : form.scope_type === "department" ? deptNames.map((d) => ({ value: d, label: d }))
    : form.scope_type === "role" ? ROLE_OPTS : desigs.map((d) => ({ value: d, label: d }));
  const active = (grants.data ?? []).filter((g) => g.active);

  return (
    <div className="space-y-4" data-testid="access-tab">
      <div className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-xs ${active.length ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900"}`} data-testid="access-mode-banner">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        {active.length
          ? <p><b>Restricted project.</b> Only admins and the users, departments, designations or roles granted below can open it. Read-only grantees can view but not change anything.</p>
          : <p><b>Open project.</b> All internal staff can access it according to their role. Add a grant to restrict it to specific people, departments or designations.</p>}
      </div>
      <div className="rounded-lg border bg-white p-4">
        <h3 className="mb-3 font-heading text-sm font-bold">Grant access</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Pick label="Grant to" value={form.scope_type} onChange={(v) => setForm({ ...form, scope_type: v, scope_value: "" })} testid="access-scope-select"
            options={[{ value: "department", label: "Department" }, { value: "designation", label: "Designation" }, { value: "user", label: "Individual user" }, { value: "role", label: "Role" }]} />
          {form.scope_type === "designation" && !desigs.length
            ? <Field label="Designation" value={form.scope_value} onChange={(v) => setForm({ ...form, scope_value: v })} testid="access-value-input" />
            : <Pick label="Who" value={form.scope_value} onChange={(v) => setForm({ ...form, scope_value: v })} testid="access-value-select" options={valueOpts} />}
          <Pick label="Access level" value={form.access} onChange={(v) => setForm({ ...form, access: v })} testid="access-level-select"
            options={[{ value: "read", label: "Read only" }, { value: "write", label: "Read & write" }]} />
          <div className="flex items-end"><Button disabled={grant.isPending || !form.scope_value} onClick={() => grant.mutate()} data-testid="access-grant-submit">Grant</Button></div>
        </div>
      </div>
      <div className="rounded-lg border bg-white">
        <h3 className="border-b px-4 py-3 font-heading text-sm font-bold">Grants & history</h3>
        {grants.isLoading ? <div className="p-4"><LoadingRows /></div> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Scope</TableHead><TableHead>Who</TableHead><TableHead>Access</TableHead><TableHead>Granted</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {(grants.data ?? []).map((g) => (
                  <TableRow key={g.id} data-testid={`access-row-${g.scope_label}`}>
                    <TableCell className="text-xs capitalize">{g.scope_type}</TableCell>
                    <TableCell className="text-xs font-medium">{g.scope_label}</TableCell>
                    <TableCell><StatusBadge status={g.access} /></TableCell>
                    <TableCell className="text-xs">{g.granted_by_name} · {fmtDate(g.created_at)}</TableCell>
                    <TableCell className="text-xs">{g.active ? <StatusBadge status="active" /> : <span className="text-muted-foreground">Revoked by {g.revoked_by_name} · {fmtDate(g.revoked_at)}</span>}</TableCell>
                    <TableCell className="text-right">{g.active ? <Button size="xs" variant="outline" onClick={() => revoke.mutate(g.id)} data-testid={`access-revoke-${g.scope_label}`}>Revoke</Button> : null}</TableCell>
                  </TableRow>
                ))}
                {!grants.data?.length ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No grants — project is open to all internal roles.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
