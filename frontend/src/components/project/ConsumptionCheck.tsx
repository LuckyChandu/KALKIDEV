import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Sparkles } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { num } from "@/lib/format";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BoqItem, ConsumptionReport, MasterRecord, MaterialNorm, NormSuggestion } from "@/lib/types";

const LABEL: Record<string, string> = {
  wastage: "Wastage", under_issued: "Under-issued", within_limit: "Within limit", no_norm: "No norm set", no_progress: "No work yet",
};

export default function ConsumptionCheck({ projectId, boq, can }: { projectId: string; boq: BoqItem[]; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const [tol, setTol] = useState("3");
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ boq_item_id: "", material_id: "", qty_per_unit: "" });
  const report = useQuery({ queryKey: ["consumption", projectId, tol], queryFn: () => apiGet<ConsumptionReport>(`/inventory/consumption?project_id=${projectId}&tolerance_pct=${Number(tol) || 0}`) });
  const norms = useQuery({ queryKey: ["norms", projectId], queryFn: () => apiGet<MaterialNorm[]>(`/inventory/norms?project_id=${projectId}`) });
  const writer = can("inventory:write");
  const sugg = useQuery({ queryKey: ["norm-suggestions", projectId], queryFn: () => apiGet<NormSuggestion[]>(`/inventory/norm-suggestions?project_id=${projectId}`), enabled: writer });
  const mats = useQuery({ queryKey: ["master", "material"], queryFn: () => apiGet<MasterRecord[]>("/master?type=material&active_only=true"), enabled: writer });
  const save = useMutation({
    mutationFn: (b: { boq_item_id: string; material_id: string; qty_per_unit: number }) => apiPost("/inventory/norms", { ...b, project_id: projectId }),
    onSuccess: () => {
      toast.success("Material norm saved");
      setForm({ boq_item_id: "", material_id: "", qty_per_unit: "" });
      qc.invalidateQueries({ queryKey: ["norms", projectId] });
      qc.invalidateQueries({ queryKey: ["consumption", projectId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const ras = useQuery({ queryKey: ["rate-analyses", projectId], queryFn: () => apiGet<{ id: string; title: string; unit: string; boq_item_id: string }[]>(`/rate-analysis?project_id=${projectId}`), enabled: writer });
  const [link, setLink] = useState({ ra: "", boq: "" });
  const doLink = useMutation({
    mutationFn: () => apiPost<{ norms_created: number }>(`/rate-analysis/${link.ra}/link?boq_item_id=${link.boq}`),
    onSuccess: (r) => {
      toast.success(`Linked — ${r.norms_created} material norm(s) filled automatically`);
      setLink({ ra: "", boq: "" });
      for (const k of ["norms", "consumption", "norm-suggestions", "rate-analyses"]) qc.invalidateQueries({ queryKey: [k, projectId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = report.data?.rows ?? [];
  const pending = (sugg.data ?? []).filter((s) => !(norms.data ?? []).some((n) => n.boq_item_id === s.boq_item_id && n.material_id === s.material_id));

  return (
    <div className="space-y-4" data-testid="consumption-check">
      <div className="rounded-lg border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <h3 className="font-heading text-sm font-bold">Material consumption check</h3>
            <p className="text-[11px] text-muted-foreground">Theoretical = approved MB executed qty × material norm per BOQ unit. Issued = stock issued to site.</p>
          </div>
          <div className="flex items-center gap-2"><Label className="text-xs">Tolerance ±%</Label><Input type="number" className="h-8 w-20" value={tol} onChange={(e) => setTol(e.target.value)} data-testid="consumption-tolerance-input" /></div>
        </div>
        {report.isLoading ? <div className="p-4"><LoadingRows /></div> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead className="w-6" /><TableHead>Material</TableHead><TableHead className="text-right">Theoretical</TableHead><TableHead className="text-right">Issued</TableHead><TableHead className="text-right">Variance</TableHead><TableHead className="text-right">Variance %</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <Fragment key={r.material_id}>
                    <TableRow data-testid={`consumption-row-${r.material_id}`} className={r.status === "wastage" ? "cursor-pointer bg-red-50/60" : "cursor-pointer"} onClick={() => setOpen(open === r.material_id ? null : r.material_id)}>
                      <TableCell>{r.lines.length ? (open === r.material_id ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />) : null}</TableCell>
                      <TableCell className="text-xs font-medium">{r.material_name}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{num(r.theoretical)} {r.unit}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{num(r.issued)}</TableCell>
                      <TableCell className={`text-right font-mono text-xs font-semibold ${r.variance > 0 ? "text-red-700" : r.variance < 0 ? "text-amber-700" : ""}`}>{r.variance > 0 ? "+" : ""}{num(r.variance)}</TableCell>
                      <TableCell className="text-right font-mono text-xs" data-testid={`consumption-pct-${r.material_id}`}>{r.variance_pct === null ? "—" : `${r.variance_pct > 0 ? "+" : ""}${r.variance_pct.toFixed(2)}%`}</TableCell>
                      <TableCell><span data-testid={`consumption-status-${r.material_id}`}><StatusBadge status={r.status} /></span><span className="sr-only">{LABEL[r.status]}</span></TableCell>
                    </TableRow>
                    {open === r.material_id ? r.lines.map((l, i) => (
                      <TableRow key={i} className="bg-slate-50">
                        <TableCell />
                        <TableCell colSpan={2} className="whitespace-normal text-[11px] text-muted-foreground">BOQ {l.boq_serial}. {l.boq_description.slice(0, 70)}</TableCell>
                        <TableCell colSpan={4} className="font-mono text-[11px] text-muted-foreground">{num(l.executed_qty)} {l.boq_unit} executed × {l.qty_per_unit} = {num(l.theoretical)}</TableCell>
                      </TableRow>
                    )) : null}
                  </Fragment>
                ))}
                {!rows.length ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">Set material norms below to start checking consumption.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {writer ? (
        <div className="rounded-lg border bg-white p-4" data-testid="norms-panel">
          <h3 className="mb-1 font-heading text-sm font-bold">Material norms (per BOQ unit, in stock unit)</h3>
          {ras.data?.length && can("estimate:write") ? (
            <div className="mb-3 grid grid-cols-2 gap-3 rounded-md border bg-slate-50 p-3 sm:grid-cols-5" data-testid="ra-link-panel">
              <div className="col-span-2"><Pick label="Rate analysis" value={link.ra} onChange={(v) => setLink({ ...link, ra: v })} testid="ra-link-select"
                options={ras.data.map((r) => ({ value: r.id, label: `${r.title} (per ${r.unit})${r.boq_item_id ? ` · BOQ ${boq.find((b) => b.id === r.boq_item_id)?.serial_no ?? "?"}` : ""}` }))} /></div>
              <div className="col-span-2"><Pick label="Link to BOQ item" value={link.boq} onChange={(v) => setLink({ ...link, boq: v })} testid="ra-link-boq-select"
                options={boq.map((b) => ({ value: b.id, label: `${b.serial_no}. ${b.description.slice(0, 45)} (${b.unit})` }))} /></div>
              <div className="flex items-end"><Button size="sm" disabled={doLink.isPending || !link.ra || !link.boq} onClick={() => doLink.mutate()} data-testid="ra-link-submit">Link & fill norms</Button></div>
            </div>
          ) : null}
          {pending.length ? (
            <div className="mb-3 space-y-1.5 rounded-md border border-sky-200 bg-sky-50 p-3" data-testid="norm-suggestions">
              <p className="flex items-center gap-1 text-xs font-semibold text-sky-900"><Sparkles className="h-3.5 w-3.5" /> Suggested from rate analysis</p>
              {pending.map((s, i) => (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>BOQ {s.boq_serial} · <b>{s.material_name}</b> = {s.qty_per_unit} {s.component_unit} <span className="text-muted-foreground">({s.component})</span></span>
                  <Button size="xs" variant="outline" onClick={() => save.mutate({ boq_item_id: s.boq_item_id, material_id: s.material_id, qty_per_unit: s.qty_per_unit })} data-testid={`norm-accept-${i}`}>Use</Button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2"><Pick label="BOQ item" value={form.boq_item_id} onChange={(v) => setForm({ ...form, boq_item_id: v })} testid="norm-boq-select"
              options={boq.map((b) => ({ value: b.id, label: `${b.serial_no}. ${b.description.slice(0, 50)} (${b.unit})` }))} /></div>
            <Pick label="Material" value={form.material_id} onChange={(v) => setForm({ ...form, material_id: v })} testid="norm-material-select"
              options={(mats.data ?? []).map((m) => ({ value: m.id, label: m.name }))} />
            <Field label="Qty per BOQ unit" type="number" value={form.qty_per_unit} onChange={(v) => setForm({ ...form, qty_per_unit: v })} testid="norm-qty-input" />
          </div>
          <Button className="mt-3" size="sm" disabled={save.isPending || !form.boq_item_id || !form.material_id || form.qty_per_unit === ""}
            onClick={() => save.mutate({ ...form, qty_per_unit: Number(form.qty_per_unit) })} data-testid="norm-save-button">Save norm</Button>
          {norms.data?.length ? (
            <div className="mt-3 overflow-x-auto rounded-md border">
              <Table>
                <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>BOQ item</TableHead><TableHead>Material</TableHead><TableHead className="text-right">Per unit</TableHead><TableHead className="text-right">Remove</TableHead></TableRow></TableHeader>
                <TableBody>
                  {norms.data.map((n) => (
                    <TableRow key={n.id} data-testid={`norm-row-${n.id}`}>
                      <TableCell className="max-w-72 whitespace-normal text-xs">{n.boq_serial}. {n.boq_description.slice(0, 60)}</TableCell>
                      <TableCell className="text-xs">{n.material_name}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{n.qty_per_unit} / {n.boq_unit}</TableCell>
                      <TableCell className="text-right"><Button size="xs" variant="ghost" onClick={() => save.mutate({ boq_item_id: n.boq_item_id, material_id: n.material_id, qty_per_unit: 0 })} data-testid={`norm-remove-${n.id}`}>Remove</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
