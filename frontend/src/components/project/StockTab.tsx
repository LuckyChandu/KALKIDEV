import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, inr, num } from "@/lib/format";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MasterRecord, StockMove, StockRow } from "@/lib/types";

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

  return (
    <div className="space-y-4" data-testid="stock-tab">
      <div className="rounded-lg border bg-white">
        <h3 className="border-b px-4 py-3 font-heading text-sm font-bold">Site stock (received − issued)</h3>
        {stock.isLoading ? <div className="p-4"><LoadingRows /></div> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Material</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Issued / consumed</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Avg rate</TableHead><TableHead className="text-right">Stock value</TableHead></TableRow></TableHeader>
              <TableBody>
                {(stock.data ?? []).map((s) => (
                  <TableRow key={s.material_id} data-testid={`stock-row-${s.material_id}`}>
                    <TableCell className="text-xs font-medium">{s.material_name}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(s.received)} {s.unit}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(s.issued)}</TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold" data-testid={`stock-balance-${s.material_id}`}>{num(s.balance)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{inr(s.avg_rate)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{inr(s.value)}</TableCell>
                  </TableRow>
                ))}
                {!stock.data?.length ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No stock yet — record a GST purchase invoice with materials, or a receipt below.</TableCell></TableRow> : null}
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
