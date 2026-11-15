import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, inr, num } from "@/lib/format";
import { Empty, LoadingRows, Money, Progress, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BoqItem, MasterRecord, Subcontract } from "@/lib/types";

const EMPTY = { subcontractor_id: "", agreement_no: "", agreement_date: "", scope: "", start_date: "", end_date: "", retention_pct: "5", tds_pct: "1" };

function NewSubcontract({ projectId, boq, onDone }: { projectId: string; boq: BoqItem[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [alloc, setAlloc] = useState<Record<string, { qty: string; rate: string }>>({});
  const subs = useQuery({ queryKey: ["master", "subcontractor"], queryFn: () => apiGet<MasterRecord[]>("/master?type=subcontractor&active_only=true"), enabled: open });
  const items = Object.entries(alloc).filter(([, v]) => Number(v.qty) > 0).map(([id, v]) => ({ boq_item_id: id, qty: Number(v.qty), rate: Number(v.rate) }));
  const total = items.reduce((s, i) => s + i.qty * i.rate, 0);
  const create = useMutation({
    mutationFn: () => apiPost(`/projects/${projectId}/subcontracts`, { ...form, retention_pct: Number(form.retention_pct), tds_pct: Number(form.tds_pct), items }),
    onSuccess: () => { toast.success("Subcontract agreement created"); setOpen(false); setForm(EMPTY); setAlloc({}); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" data-testid="subcontract-create-button" />}><Plus className="mr-1 h-3.5 w-3.5" /> New subcontract</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl" data-testid="subcontract-create-dialog">
        <DialogHeader><DialogTitle>New subcontract agreement</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2"><Pick label="Subcontractor (Master Data)" value={form.subcontractor_id} onChange={(v) => setForm({ ...form, subcontractor_id: v })} testid="subcontract-party-select"
            options={(subs.data ?? []).map((s) => ({ value: s.id, label: `${s.name}${s.category ? ` · ${s.category}` : ""}` }))} /></div>
          <Field label="Agreement no." value={form.agreement_no} onChange={(v) => setForm({ ...form, agreement_no: v })} testid="subcontract-agreement-input" />
          <Field label="Agreement date" type="date" value={form.agreement_date} onChange={(v) => setForm({ ...form, agreement_date: v })} testid="subcontract-date-input" />
          <div className="col-span-2 sm:col-span-4"><Field label="Scope of work" value={form.scope} onChange={(v) => setForm({ ...form, scope: v })} testid="subcontract-scope-input" /></div>
          <Field label="Start" type="date" value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} testid="subcontract-start-input" />
          <Field label="End" type="date" value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} testid="subcontract-end-input" />
          <Field label="Retention %" type="number" value={form.retention_pct} onChange={(v) => setForm({ ...form, retention_pct: v })} testid="subcontract-retention-input" />
          <Field label="TDS %" type="number" value={form.tds_pct} onChange={(v) => setForm({ ...form, tds_pct: v })} testid="subcontract-tds-input" />
        </div>
        <p className="mt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Allocate BOQ work</p>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>BOQ item</TableHead><TableHead className="text-right">BOQ qty</TableHead><TableHead className="w-28">Sub qty</TableHead><TableHead className="w-28">Sub rate</TableHead></TableRow></TableHeader>
            <TableBody>
              {boq.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="max-w-72 whitespace-normal text-xs">{b.serial_no}. {b.description}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{num(b.qty)} {b.unit}</TableCell>
                  <TableCell><Input type="number" className="h-8" value={alloc[b.id]?.qty ?? ""} data-testid={`subcontract-qty-${b.serial_no}`}
                    onChange={(e) => setAlloc({ ...alloc, [b.id]: { qty: e.target.value, rate: alloc[b.id]?.rate ?? String(b.rate) } })} /></TableCell>
                  <TableCell><Input type="number" className="h-8" value={alloc[b.id]?.rate ?? String(b.rate)} data-testid={`subcontract-rate-${b.serial_no}`}
                    onChange={(e) => setAlloc({ ...alloc, [b.id]: { qty: alloc[b.id]?.qty ?? "", rate: e.target.value } })} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-between">
          <p className="text-sm">Contract value: <span className="font-mono font-bold" data-testid="subcontract-total">{inr(total)}</span></p>
          <Button disabled={create.isPending || !items.length || !form.subcontractor_id} onClick={() => create.mutate()} data-testid="subcontract-create-submit">Create agreement</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RaiseBill({ sc, onDone }: { sc: Subcontract; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [qtys, setQtys] = useState<Record<number, string>>({});
  const lines = Object.entries(qtys).filter(([, v]) => Number(v) > 0).map(([i, v]) => ({ item_index: Number(i), qty: Number(v) }));
  const gross = lines.reduce((s, l) => s + l.qty * sc.items[l.item_index].rate, 0);
  const create = useMutation({
    mutationFn: () => apiPost(`/subcontracts/${sc.id}/bills`, { lines }),
    onSuccess: () => { toast.success("Bill submitted for approval"); setOpen(false); setQtys({}); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="xs" variant="outline" disabled={sc.status !== "active"} data-testid={`subcontract-bill-button-${sc.agreement_no}`} />}>Raise RA bill</DialogTrigger>
      <DialogContent className="sm:max-w-2xl" data-testid="subbill-dialog">
        <DialogHeader><DialogTitle>Running bill — {sc.agreement_no}</DialogTitle></DialogHeader>
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Item</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="w-28">This bill</TableHead></TableRow></TableHeader>
          <TableBody>
            {sc.items.map((it, i) => (
              <TableRow key={i}>
                <TableCell className="max-w-64 whitespace-normal text-xs">{it.serial_no}. {it.description}</TableCell>
                <TableCell className="text-right font-mono text-xs">{num(it.balance_qty)} {it.unit}</TableCell>
                <TableCell className="text-right font-mono text-xs">{inr(it.rate)}</TableCell>
                <TableCell><Input type="number" className="h-8" value={qtys[i] ?? ""} onChange={(e) => setQtys({ ...qtys, [i]: e.target.value })} data-testid={`subbill-qty-${i}`} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">
          <p>Gross <b className="font-mono">{inr(gross)}</b></p>
          <p>Retention {sc.retention_pct}% <b className="font-mono">{inr((gross * sc.retention_pct) / 100)}</b></p>
          <p>TDS {sc.tds_pct}% <b className="font-mono">{inr((gross * sc.tds_pct) / 100)}</b></p>
          <p>Net <b className="font-mono">{inr(gross * (1 - (sc.retention_pct + sc.tds_pct) / 100))}</b></p>
        </div>
        <Button disabled={create.isPending || !lines.length} onClick={() => create.mutate()} data-testid="subbill-submit">Submit bill</Button>
      </DialogContent>
    </Dialog>
  );
}

export default function SubcontractTab({ projectId, boq, can }: { projectId: string; boq: BoqItem[]; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["subcontracts", projectId], queryFn: () => apiGet<Subcontract[]>(`/projects/${projectId}/subcontracts`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["subcontracts", projectId] });
    qc.invalidateQueries({ queryKey: ["vouchers"] });
  };
  const act = useMutation({
    mutationFn: ({ path }: { path: string }) => apiPost<{ voucher_no?: string }>(path),
    onSuccess: (r) => { toast.success(r?.voucher_no ? `Paid — voucher ${r.voucher_no}` : "Updated"); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (list.isLoading) return <LoadingRows />;
  const rows = list.data ?? [];
  return (
    <div className="space-y-4" data-testid="subcontract-tab">
      <div className="flex items-center justify-between">
        <h3 className="font-heading text-sm font-bold">Subcontractor workspace</h3>
        {can("subcontract:write") && boq.length ? <NewSubcontract projectId={projectId} boq={boq} onDone={refresh} /> : null}
      </div>
      {!rows.length ? <Empty label="No subcontracts yet" hint="Allocate BOQ work to a subcontractor from Master Data to track agreements, bills and payments." /> : null}
      {rows.map((sc) => (
        <div key={sc.id} className="rounded-lg border bg-white" data-testid={`subcontract-card-${sc.agreement_no}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
            <div>
              <p className="font-heading text-sm font-bold">{sc.subcontractor_name} <span className="font-mono text-xs font-normal text-muted-foreground">· {sc.agreement_no}</span></p>
              <p className="text-xs text-muted-foreground">{sc.scope || sc.trade || "—"} · {fmtDate(sc.start_date)} → {fmtDate(sc.end_date)} · Retention {sc.retention_pct}% · TDS {sc.tds_pct}%</p>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge status={sc.status} />
              {can("subcontract:write") ? <RaiseBill sc={sc} onDone={refresh} /> : null}
              {can("subcontract:approve") && sc.status === "active" ? <Button size="xs" variant="ghost" onClick={() => act.mutate({ path: `/subcontracts/${sc.id}/status?status=completed` })} data-testid={`subcontract-complete-${sc.agreement_no}`}>Mark complete</Button> : null}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 px-4 py-3 text-xs sm:grid-cols-5">
            <div><p className="text-muted-foreground">Contract value</p><Money value={sc.contract_value} className="font-bold" /></div>
            <div><p className="text-muted-foreground">Billed</p><Money value={sc.billed_amount} className="font-bold" /></div>
            <div><p className="text-muted-foreground">Paid (net)</p><Money value={sc.paid_amount} className="font-bold" /></div>
            <div><p className="text-muted-foreground">Retention held</p><Money value={sc.retention_held} className="font-bold" /></div>
            <div><p className="text-muted-foreground">Progress</p><Progress pct={sc.progress_pct} /></div>
          </div>
          <div className="overflow-x-auto border-t">
            <Table>
              <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Allocated item</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Billed</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
              <TableBody>
                {sc.items.map((it, i) => (
                  <TableRow key={i}>
                    <TableCell className="max-w-72 whitespace-normal text-xs">{it.serial_no}. {it.description}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(it.qty)} {it.unit}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{inr(it.rate)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{inr(it.amount)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(it.billed_qty)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{num(it.balance_qty)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {sc.bills.length ? (
            <div className="overflow-x-auto border-t">
              <Table>
                <TableHeader><TableRow className="bg-[#F8FAFC]"><TableHead>Bill</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Gross</TableHead><TableHead className="text-right">Retention</TableHead><TableHead className="text-right">TDS</TableHead><TableHead className="text-right">Net</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
                <TableBody>
                  {sc.bills.map((b) => (
                    <TableRow key={b.id} data-testid={`subbill-row-${b.bill_no}`}>
                      <TableCell className="font-mono text-xs font-semibold">{b.bill_no}</TableCell>
                      <TableCell className="text-xs">{fmtDate(b.bill_date)}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(b.gross)}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(b.retention)}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{inr(b.tds)}</TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold">{inr(b.net)}</TableCell>
                      <TableCell><StatusBadge status={b.status} />{b.voucher_no ? <span className="ml-1 font-mono text-[11px] text-muted-foreground">{b.voucher_no}</span> : null}</TableCell>
                      <TableCell className="space-x-1 text-right">
                        {b.status === "submitted" && can("subcontract:approve") ? <>
                          <Button size="xs" onClick={() => act.mutate({ path: `/subcontract-bills/${b.id}/approve` })} data-testid={`subbill-approve-${b.bill_no}`}>Approve</Button>
                          <Button size="xs" variant="outline" onClick={() => act.mutate({ path: `/subcontract-bills/${b.id}/reject` })} data-testid={`subbill-reject-${b.bill_no}`}>Reject</Button>
                        </> : null}
                        {b.status === "approved" && can("accounting:write") ? <Button size="xs" onClick={() => act.mutate({ path: `/subcontract-bills/${b.id}/pay` })} data-testid={`subbill-pay-${b.bill_no}`}>Pay {inr(b.net)}</Button> : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
