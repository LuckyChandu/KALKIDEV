import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { apiGet, apiPatch, apiPost } from "@/lib/api";
import { useHasPermission } from "@/lib/session";
import { Empty, LoadingRows, PageHeader } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MasterRecord } from "@/lib/types";

const TYPES: [string, string][] = [
  ["department", "Departments"], ["material", "Materials"], ["account_head", "Account Heads"], ["client", "Clients"],
  ["vendor", "Vendors"], ["employee", "Employees"], ["subcontractor", "Subcontractors"],
];
const EMPTY = { code: "", name: "", category: "", contact: "", details: "" };

export default function MasterData() {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [type, setType] = useState("department");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const rows = useQuery({
    queryKey: ["master", type, search],
    queryFn: () => apiGet<MasterRecord[]>(`/master?type=${type}&search=${encodeURIComponent(search)}`),
  });
  const done = (msg: string) => { toast.success(msg); qc.invalidateQueries({ queryKey: ["master"] }); };
  const create = useMutation({
    mutationFn: () => apiPost("/master", { ...form, type }),
    onSuccess: () => { done("Record added"); setOpen(false); setForm({ ...EMPTY }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const toggle = useMutation({
    mutationFn: (r: MasterRecord) => apiPatch(`/master/${r.id}`, { active: !r.active }),
    onSuccess: () => done("Record updated"),
    onError: (e: Error) => toast.error(e.message),
  });
  const label = TYPES.find((t) => t[0] === type)?.[1] ?? type;

  return (
    <div className="space-y-4">
      <PageHeader title="Master Data" subtitle="One source for departments, materials, accounts, clients, vendors, employees and subcontractors — reused in dropdowns across the ERP" />
      <div className="flex flex-wrap gap-1.5" data-testid="master-type-tabs">
        {TYPES.map(([v, l]) => (
          <Button key={v} size="sm" variant={type === v ? "default" : "outline"} data-testid={`master-type-${v}`} onClick={() => setType(v)}>{l}</Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-72" placeholder={`Search ${label.toLowerCase()}…`} value={search} onChange={(e) => setSearch(e.target.value)} data-testid="master-search-input" />
        {can("config:manage") && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button data-testid="master-add-button" />}><Plus className="mr-1.5 h-4 w-4" /> Add {label.replace(/s$/, "").toLowerCase()}</DialogTrigger>
            <DialogContent className="sm:max-w-md" data-testid="master-add-dialog">
              <DialogHeader><DialogTitle>Add to {label}</DialogTitle></DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>Code</Label><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} data-testid="master-code-input" /></div>
                <div className="space-y-1.5"><Label>Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="master-name-input" /></div>
                <div className="space-y-1.5"><Label>Category / designation</Label><Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} data-testid="master-category-input" /></div>
                <div className="space-y-1.5"><Label>Contact</Label><Input value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} data-testid="master-contact-input" /></div>
                <div className="col-span-2 space-y-1.5"><Label>Details (GSTIN, address, scope…)</Label><Input value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} data-testid="master-details-input" /></div>
                <Button className="col-span-2" disabled={!form.name.trim() || create.isPending} onClick={() => create.mutate()} data-testid="master-save-button">Save</Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
      {rows.isLoading ? <LoadingRows rows={5} /> : !rows.data?.length ? <Empty label={`No ${label.toLowerCase()} yet`} /> : (
        <div className="overflow-x-auto rounded-lg border bg-white" data-testid="master-table">
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead><TableHead>Contact</TableHead><TableHead>Details</TableHead><TableHead>Status</TableHead>{can("config:manage") && <TableHead />}</TableRow></TableHeader>
            <TableBody>
              {rows.data.map((r) => (
                <TableRow key={r.id} data-testid={`master-row-${r.code || r.id}`}>
                  <TableCell className="font-mono text-xs">{r.code || "—"}</TableCell>
                  <TableCell className="text-xs font-medium">{r.name}</TableCell>
                  <TableCell className="text-xs">{r.category || "—"}</TableCell>
                  <TableCell className="text-xs">{r.contact || "—"}</TableCell>
                  <TableCell className="max-w-72 whitespace-normal break-words text-xs">{r.details || "—"}</TableCell>
                  <TableCell><Badge variant="outline" className={r.active ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-500"}>{r.active ? "Active" : "Inactive"}</Badge></TableCell>
                  {can("config:manage") && <TableCell className="text-right"><Button size="xs" variant="outline" data-testid={`master-toggle-${r.code || r.id}`} onClick={() => toggle.mutate(r)}>{r.active ? "Deactivate" : "Activate"}</Button></TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
