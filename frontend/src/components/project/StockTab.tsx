import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { apiGet, apiPost, apiPut } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { fmtDate, inr, num } from "@/lib/format";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MasterRecord, StockLevelSet, StockMove, StockRow } from "@/lib/types";
import PurchaseRequests, { RaisePrButton } from "@/components/project/PurchaseRequests";

const EMPTY = { material_id: "", move_type: "out", qty: "", rate: "", date: "", ref: "", remarks: "" };

export default function StockTab({ projectId, can }: { projectId: string; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const stock = useQuery({ queryKey: ["stock", projectId], queryFn: () => apiGet<StockRow[]>(`/inventory/stock?project_id=${projectId}`) });
  const moves = useQuery({ queryKey: ["stock-moves", projectId], queryFn: () => apiGet<StockMove[]>(`/inventory/moves?project_id=${projectId}`) });
  const mats = useQuery({ queryKey: ["master", "material"], queryFn: () => apiGet<MasterRecord[]>("/master?type=material&active_only=true"), enabled: can("inventory:write") });
  const save = useMutation({
    mutationFn: () => apiPost("/inventory/moves", { ...form, project_id: projectId, qty: Number(form.qty), rate: Number(form.rate || 0) }),
    onSuccess: () => {
      toast.success(form.move_type === "out" ? "Material issued to site" : "Stock received");
      setForm(EMPTY);
      qc.invalidateQueries({ queryKey: ["stock", projectId] });
      qc.invalidateQueries({ queryKey: ["stock-moves", projectId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const setMin = useMutation({
    mutationFn: (body: StockLevelSet) => apiPut("/inventory/min-level", body),
    onSuccess: () => {
      toast.success("Minimum stock level saved");
      qc.invalidateQueries({ queryKey: ["stock", projectId] });
      qc.invalidateQueries({ queryKey: ["stock-alerts"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const low = (stock.data ?? []).filter((s) => s.low);
  const unlisted = (mats.data ?? []).filter((m) => !(stock.data ?? []).some((s) => s.material_id === m.id));

  return (
    <div className="space-y-4" data-testid="stock-tab">
      {low.length ? (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" data-testid="stock-low-banner">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p><b>{low.length} material{low.length > 1 ? "s" : ""} at or below minimum level — reorder now:</b> {low.map((s) => `${s.material_name} (${num(s.balance)} left, min ${num(s.min_qty)})`).join(" · ")}</p>
        </div>
      ) : null}
      <div className="rounded-lg border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h3 className="font-heading text-sm font-bold">Site stock (received − issued)</h3>
          {can("inventory:write") && unlisted.length ? (
            <div className="w-64"><Pick value="" placeholder="Set minimum for another material…" testid="stock-add-min-select" className=""
              onChange={(v) => v && setMin.mutate({ project_id: projectId, material_id: v, min_qty: 1 })}
              options={unlisted.map((m) => ({ value: m.id, label: m.name }))} /></div>
          ) : null}
        </div>
        {stock.isLoading ? <div className="p-4"><LoadingRows /></div> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Material</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Issued / consumed</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="w-32 text-right">Min level</TableHead><TableHead className="text-right">Avg rate</TableHead><TableHead className="text-right">Stock value</TableHead></TableRow></TableHeader>
              <TableBody>
                {(stock.data ?? []).map((s) => (
                  <TableRow key={s.material_id} data-testid={`stock-row-${s.material_id}`} className={s.low ? "bg-red-50/60" : undefined}>
                    <TableCell className="text-xs font-medium">
                      {s.material_name}
                      {s.low ? <span className="ml-2 inline-flex items-center gap-1 rounded border border-red-200 bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700" data-testid={`stock-low-${s.material_id}`}><AlertTriangle className="h-3 w-3" />Reorder · short {num(s.shortfall)}</span> : null}
                      {s.low && s.open_pr_no ? <span className="ml-1.5 font-mono text-[10px] text-sky-700" data-testid={`stock-open-pr-${s.material_id}`}>{s.open_pr_no} open</span> : null}
                      {s.low && !s.open_pr_no && can("inventory:write") ? <span className="ml-1.5"><RaisePrButton projectId={projectId} materialId={s.material_id} shortfall={s.shortfall} testid={`stock-raise-pr-${s.material_id}`} /></span> : null}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(s.received)} {s.unit}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(s.issued)}</TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold" data-testid={`stock-balance-${s.material_id}`}>{num(s.balance)}</TableCell>
                    <TableCell className="text-right">
                      {can("inventory:write") ? (
                        <Input type="number" min={0} defaultValue={s.min_qty || ""} placeholder="—" className="ml-auto h-8 w-24 text-right font-mono text-xs" data-testid={`stock-min-${s.material_id}`}
                          onBlur={(e) => { const v = Number(e.target.value || 0); if (v !== s.min_qty) setMin.mutate({ project_id: projectId, material_id: s.material_id, min_qty: v }); }} />
                      ) : <span className="font-mono text-xs">{s.min_qty ? num(s.min_qty) : "—"}</span>}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">{inr(s.avg_rate)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{inr(s.value)}</TableCell>
                  </TableRow>
                ))}
                {!stock.data?.length ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">No stock yet — record a GST purchase invoice with materials, or a receipt below.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {can("inventory:write") ? (
        <div className="rounded-lg border bg-white p-4" data-testid="stock-move-form">
          <h3 className="mb-3 font-heading text-sm font-bold">Record stock movement</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Pick label="Material" value={form.material_id} onChange={(v) => setForm({ ...form, material_id: v })} testid="stock-material-select"
              options={(mats.data ?? []).map((m) => ({ value: m.id, label: m.name }))} />
            <Pick label="Movement" value={form.move_type} onChange={(v) => setForm({ ...form, move_type: v })} testid="stock-type-select"
              options={[{ value: "out", label: "Issue / consumption" }, { value: "in", label: "Receipt" }]} />
            <Field label="Quantity" type="number" value={form.qty} onChange={(v) => setForm({ ...form, qty: v })} testid="stock-qty-input" />
            {form.move_type === "in" ? <Field label="Rate" type="number" value={form.rate} onChange={(v) => setForm({ ...form, rate: v })} testid="stock-rate-input" />
              : <Field label="Issued for (work / WBS)" value={form.remarks} onChange={(v) => setForm({ ...form, remarks: v })} testid="stock-remarks-input" />}
            <Field label="Date" type="date" value={form.date} onChange={(v) => setForm({ ...form, date: v })} testid="stock-date-input" />
            <Field label="Reference (MRN / issue slip)" value={form.ref} onChange={(v) => setForm({ ...form, ref: v })} testid="stock-ref-input" />
            <div className="col-span-2 flex items-end"><Button disabled={save.isPending || !form.material_id || !Number(form.qty)} onClick={() => save.mutate()} data-testid="stock-move-submit">Save movement</Button></div>
          </div>
        </div>
      ) : null}

      <PurchaseRequests projectId={projectId} />

      <div className="rounded-lg border bg-white">
        <h3 className="border-b px-4 py-3 font-heading text-sm font-bold">Stock ledger</h3>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Date</TableHead><TableHead>Material</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Value</TableHead><TableHead>Reference</TableHead><TableHead>By</TableHead></TableRow></TableHeader>
            <TableBody>
              {(moves.data ?? []).map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-xs">{fmtDate(m.date)}</TableCell>
                  <TableCell className="text-xs">{m.material_name}</TableCell>
                  <TableCell><StatusBadge status={m.move_type} /></TableCell>
                  <TableCell className="text-right font-mono text-xs">{num(m.qty)} {m.unit}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{inr(m.value)}</TableCell>
                  <TableCell className="max-w-56 whitespace-normal text-xs">{m.ref}{m.remarks ? ` · ${m.remarks}` : ""}</TableCell>
                  <TableCell className="text-xs">{m.created_by_name}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
