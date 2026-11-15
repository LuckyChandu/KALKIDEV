import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileDown, FileSpreadsheet, Plus, Wallet } from "lucide-react";
import { apiGet, apiPost, apiPatch } from "@/lib/api";
import { fmtDate, inr, num, titleize } from "@/lib/format";
import { Empty, Money, StatusBadge } from "@/components/erp";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BillLine, ContractorBill, ClientBill, NextBillPrefill, NextClientBillPrefill } from "@/lib/types";

type Kind = "contractor" | "client";

export default function BillingTab({ projectId, kind, can }: { projectId: string; kind: Kind; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const [detailId, setDetailId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [lines, setLines] = useState<BillLine[]>([]);
  const [advance, setAdvance] = useState("0");
  const [escalation, setEscalation] = useState("0");
  const [otherLabel, setOtherLabel] = useState("");
  const [otherAmount, setOtherAmount] = useState("");
  const [payOpen, setPayOpen] = useState<{ bill: ContractorBill | ClientBill } | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState("bank");

  const base = kind === "contractor" ? "/bills/contractor" : "/bills/client";
  const bills = useQuery({
    queryKey: ["bills", kind, projectId],
    queryFn: () => apiGet<(ContractorBill | ClientBill)[]>(`${base}?project_id=${projectId}`),
  });
  const prefill = useQuery({
    queryKey: ["bill-prefill", kind, projectId],
    queryFn: () => apiGet<NextBillPrefill | NextClientBillPrefill>(`${base}/next/${projectId}`),
    enabled: createOpen,
  });
  const detail = bills.data?.find((b) => b.id === detailId) ?? null;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["bills", kind, projectId] });
    qc.invalidateQueries({ queryKey: ["project", projectId] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["approvals"] });
    qc.invalidateQueries({ queryKey: ["vouchers"] });
  };

  const run = (fn: () => Promise<unknown>, msg: string) =>
    fn().then(() => { toast.success(msg); invalidate(); setDetailId(null); }).catch((e: Error) => toast.error(e.message));

  const openCreate = () => {
    setLines([]);
    setAdvance("0");
    setEscalation("0");
    setOtherLabel("");
    setOtherAmount("");
    setCreateOpen(true);
  };
  // seed rows from prefill once loaded
  if (createOpen && !lines.length && prefill.data?.lines.length) setLines(prefill.data.lines.map((l) => ({ ...l })));

  const ceilingOf = (l: BillLine) => Math.max(0, Number((l.approved_qty ?? 0)) - Number(l.prev_qty));
  const gross = lines.reduce((s, l) => s + l.curr_qty * l.rate, 0);
  const rates = (prefill.data && "tax_rates" in prefill.data ? prefill.data.tax_rates : {}) as Record<string, number>;
  const dedTotal = kind === "contractor"
    ? gross * ((rates.retention ?? 0) + (rates.tds_it ?? 0) + (rates.gst_tds ?? 0) + (rates.labour_cess ?? 0)) / 100
      + Number(advance || 0) + Number(otherAmount || 0)
    : 0;
  const net = kind === "contractor" ? gross - dedTotal : gross + Number(escalation || 0);

  const createBill = () =>
    run(async () => {
      const payload = kind === "contractor"
        ? { project_id: projectId, lines: lines.filter((l) => l.curr_qty > 0), advance_recovery: Number(advance) || 0, others: otherAmount ? [{ label: otherLabel || "Other deduction", amount: Number(otherAmount) }] : [] }
        : { project_id: projectId, lines: lines.filter((l) => l.curr_qty > 0), escalation: Number(escalation) || 0 };
      await apiPost(base, payload);
      setCreateOpen(false);
      setLines([]);
    }, `${kind === "contractor" ? "Contractor" : "Client"} bill created as draft`);

  const patchBill = (id: string) =>
    run(async () => {
      await apiPatch(`${base}/${id}`, { lines: lines.filter((l) => l.curr_qty >= 0), advance_recovery: Number(advance) || 0, others: otherAmount ? [{ label: otherLabel || "Other", amount: Number(otherAmount) }] : [] });
      setDetailId(null);
      setLines([]);
    }, "Draft bill updated");

  const detailIsContractor = detail !== null && "deductions" in detail;
  const outstanding = detail ? Math.max(0, (detail as ContractorBill).net_payable - (detail as ContractorBill).paid_amount) : 0;

  const actionButtons = (bill: ContractorBill | ClientBill) => {
    const out: { label: string; testid: string; onClick: () => void }[] = [];
    if (kind === "contractor") {
      const b = bill as ContractorBill;
      if (b.status === "draft" && can("bill_contractor:write")) out.push({ label: "Submit", testid: `cbill-submit-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/submit`), "Bill submitted for check") });
      if (b.status === "submitted" && can("bill_contractor:verify")) {
        out.push({ label: "Check", testid: `cbill-check-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/check`), "Bill checked") });
        out.push({ label: "Return", testid: `cbill-return-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/reject?note=${encodeURIComponent("Returned by checker")}`), "Bill returned") });
      }
      if (["submitted", "checked"].includes(b.status) && can("bill_contractor:approve")) out.push({ label: "Approve", testid: `cbill-approve-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/approve`), "Bill approved") });
      if (b.status === "approved" && can("bill_contractor:certify")) out.push({ label: "Certify", testid: `cbill-certify-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/certify`), "Bill certified for payment") });
      if (["certified"].includes(b.status) && can("accounting:write")) out.push({ label: "Record payment", testid: `cbill-pay-${b.bill_no}`, onClick: () => { setPayAmount(String(Math.max(0, b.net_payable - b.paid_amount))); setPayOpen({ bill: b }); } });
    } else {
      const b = bill as ClientBill;
      if (b.status === "draft" && can("bill_client:write")) out.push({ label: "Submit", testid: `clbill-submit-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/submit`), "Client bill submitted") });
      if (b.status === "submitted" && can("bill_client:approve")) out.push({ label: "Approve", testid: `clbill-approve-${b.bill_no}`, onClick: () => run(() => apiPost(`${base}/${b.id}/approve`), "Client bill approved") });
      if (b.status === "approved" && can("accounting:write")) out.push({ label: "Record receipt", testid: `clbill-receipt-${b.bill_no}`, onClick: () => { setPayAmount(String(Math.max(0, b.net_payable - b.paid_amount))); setPayOpen({ bill: b }); } });
    }
    return out;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {((kind === "contractor" && can("bill_contractor:write")) || (kind === "client" && can("bill_client:write"))) && (
          <Button data-testid={`${kind}-bill-create-button`} onClick={openCreate}>
            <Plus className="mr-1.5 h-4 w-4" /> New {kind === "contractor" ? "RA bill" : "client bill"}
          </Button>
        )}
        {detail && (
          <>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/${kind === "contractor" ? "contractor" : "client"}-bill/${detail.id}?format=pdf`} target="_blank" rel="noreferrer" data-testid="bill-export-pdf"><FileDown className="mr-1 h-3.5 w-3.5" /> PDF</a>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/${kind === "contractor" ? "contractor" : "client"}-bill/${detail.id}?format=xlsx`} target="_blank" rel="noreferrer" data-testid="bill-export-xlsx"><FileSpreadsheet className="mr-1 h-3.5 w-3.5" /> Excel</a>
          </>
        )}
      </div>

      {bills.isLoading ? <Empty label="Loading bills…" /> : !bills.data?.length ? (
        <Empty
          label={`No ${kind} bills yet`}
          hint={kind === "contractor"
            ? "RA bills pre-fill from APPROVED measurement book quantities — certified quantities can never be double-billed."
            : "Client bills raise work-executed statements against the same approved measurements."}
        />
      ) : (
        <div className="rounded-lg border bg-white" data-testid={`${kind}-bills-table`}>
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>Bill</TableHead><TableHead>Period</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                {kind === "contractor" && <TableHead className="text-right">Deductions</TableHead>}
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bills.data.map((b) => (
                <TableRow key={b.id} className="cursor-pointer hover:bg-slate-50" data-testid={`${kind}-bill-row-${b.bill_no}`} onClick={() => setDetailId(detailId === b.id ? null : b.id)}>
                  <TableCell className="font-mono text-xs font-semibold">{b.bill_no}</TableCell>
                  <TableCell className="text-xs">{fmtDate(b.period_from)} – {fmtDate(b.period_to)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(b.gross)}</TableCell>
                  {kind === "contractor" && <TableCell className="text-right font-mono tabular-nums">{inr((b as ContractorBill).deductions?.total ?? 0)}</TableCell>}
                  <TableCell className="text-right font-mono tabular-nums font-semibold">{inr(b.net_payable)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(b.paid_amount)}</TableCell>
                  <TableCell><StatusBadge status={b.status} /></TableCell>
                  <TableCell className="flex flex-wrap justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    {actionButtons(b).map((a) => (
                      <Button key={a.testid} size="xs" variant={a.label.startsWith("Record") ? "outline" : "default"} data-testid={a.testid} onClick={a.onClick}>{a.label}</Button>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* bill detail */}
      {detail && (
        <div className="rounded-lg border bg-white p-4" data-testid="bill-detail-panel">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-heading text-sm font-bold">{detail.bill_no} — {titleize(detail.bill_type)} bill #{kind === "contractor" ? (detail as ContractorBill).ra_number : ""}</h3>
              <p className="text-xs text-muted-foreground">Status {titleize(detail.status)} · submitted by {detail.submitted_by_name || "—"}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setDetailId(null)} data-testid="bill-detail-close">Close</Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>#</TableHead><TableHead>Description</TableHead><TableHead>Unit</TableHead>
                <TableHead className="text-right">Prev</TableHead><TableHead className="text-right">Current</TableHead>
                <TableHead className="text-right">Cum</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="font-mono">{l.serial_no}</TableCell>
                  <TableCell className="max-w-80 text-xs">{l.item_code ? `[${l.item_code}] ` : ""}{l.description}</TableCell>
                  <TableCell className="text-xs">{l.unit}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{num(l.prev_qty)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums font-semibold">{num(l.curr_qty)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{num(l.cum_qty)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(l.rate)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(l.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {detailIsContractor && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2" data-testid="bill-deductions-panel">
              <div className="rounded-md border p-3 text-xs">
                <p className="mb-1.5 font-semibold uppercase tracking-wider text-muted-foreground">Statutory deductions</p>
                {(() => {
                  const d = (detail as ContractorBill).deductions;
                  return [
                    [`Retention @ ${d.retention_pct ?? 0}%`, d.retention], [`TDS (IT Act) @ ${d.tds_it_pct ?? 0}%`, d.tds_it],
                    [`GST-TDS @ ${d.gst_tds_pct ?? 0}%`, d.gst_tds], [`Labour cess @ ${d.labour_cess_pct ?? 0}%`, d.labour_cess],
                    ["Advance recovery", d.advance_recovery], ...(d.others ?? []).map((o) => [o.label, o.amount] as [string, number]),
                  ].filter(([, v]) => Number(v) > 0).map(([k, v]) => (
                    <div key={String(k)} className="flex justify-between py-0.5"><span>{k}</span><span className="font-mono tabular-nums">{inr(Number(v))}</span></div>
                  ));
                })()}
                <div className="mt-1 flex justify-between border-t pt-1 font-semibold"><span>Total deductions</span><Money value={(detail as ContractorBill).deductions.total} /></div>
              </div>
              <div className="rounded-md border bg-[#E0F2FE] p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#075985]">Net payable certificate</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums" data-testid="bill-net-payable">{inr((detail as ContractorBill).net_payable)}</p>
                <p className="mt-1 text-xs text-[#075985]">Paid {inr((detail as ContractorBill).paid_amount)} · Outstanding {inr(Math.max(0, (detail as ContractorBill).net_payable - (detail as ContractorBill).paid_amount))}</p>
              </div>
            </div>
          )}
          {detail.history?.length ? (
            <div className="mt-3 rounded-md border bg-[#F8FAFC] p-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Approval timeline</p>
              <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                {detail.history.map((h, i) => <li key={i} data-testid="bill-history-entry">{titleize(h.action)} — {h.by} · {new Date(h.at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}{h.note ? ` · ${h.note}` : ""}</li>)}
              </ul>
            </div>
          ) : null}
        </div>
      )}

      {/* create bill dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-3xl" data-testid="bill-create-dialog">
          <DialogHeader>
            <DialogTitle>New {kind === "contractor" ? "contractor RA bill" : "client bill"} {prefill.data && "bill_no" in prefill.data ? `— ${prefill.data.bill_no}` : ""}</DialogTitle>
          </DialogHeader>
          {prefill.isLoading ? <p className="text-sm text-muted-foreground">Loading billable quantities from approved measurements…</p> : !prefill.data?.lines.length ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="bill-no-lines-note">No unbilled quantities — approve more measurement sheets first (approved cumulative minus already certified).</p>
          ) : (
            <div className="space-y-3">
              <Table>
                <TableHeader>
                  <TableRow className="bg-[#F1F5F9]">
                    <TableHead>Description</TableHead><TableHead className="text-right">Prev</TableHead>
                    <TableHead className="text-right">Billable ceiling</TableHead><TableHead className="text-right">Current qty</TableHead>
                    <TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l, i) => (
                    <TableRow key={l.id}>
                      <TableCell className="max-w-72 text-xs">{l.item_code ? `[${l.item_code}] ` : ""}{l.description}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{num(l.prev_qty)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums text-[#0284C7]">{num(ceilingOf(l))}</TableCell>
                      <TableCell>
                        <Input className="w-24 text-right" type="number" value={l.curr_qty}
                          onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, curr_qty: Math.min(Number(e.target.value) || 0, ceilingOf(l)) } : x))}
                          data-testid={`bill-line-qty-${i}`} />
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{inr(l.rate)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{inr(l.curr_qty * l.rate)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {kind === "contractor" ? (
                  <>
                    <div className="space-y-1.5"><Label>Mobilization advance recovery (₹)</Label><Input type="number" value={advance} onChange={(e) => setAdvance(e.target.value)} data-testid="bill-advance-input" /></div>
                    <div className="space-y-1.5"><Label>Other deduction label</Label><Input value={otherLabel} onChange={(e) => setOtherLabel(e.target.value)} data-testid="bill-other-label-input" placeholder="e.g. Water charges" /></div>
                    <div className="space-y-1.5"><Label>Other deduction amount (₹)</Label><Input type="number" value={otherAmount} onChange={(e) => setOtherAmount(e.target.value)} data-testid="bill-other-amount-input" /></div>
                  </>
                ) : (
                  <div className="space-y-1.5"><Label>Price escalation claim (₹)</Label><Input type="number" value={escalation} onChange={(e) => setEscalation(e.target.value)} data-testid="bill-escalation-input" /></div>
                )}
              </div>
              <div className="rounded-md border bg-[#E0F2FE] px-3 py-2 text-sm">
                Gross <Money value={gross} className="font-semibold" />
                {kind === "contractor" ? <> · Deductions <Money value={dedTotal} /> · Net payable <Money value={net} className="font-bold" /></> : <> · Escalation <Money value={Number(escalation)} /> · Net claim <Money value={net} className="font-bold" /></>}
                <p className="mt-0.5 text-[11px] text-[#075985]">Statutory percentages are applied server-side from the effective tax configuration at save time.</p>
              </div>
              <Button className="w-full" onClick={createBill} data-testid="bill-create-submit">Create draft bill</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* payment / receipt dialog */}
      <Dialog open={payOpen !== null} onOpenChange={(o) => !o && setPayOpen(null)}>
        <DialogContent className="sm:max-w-sm" data-testid="bill-payment-dialog">
          <DialogHeader><DialogTitle>{kind === "contractor" ? "Record payment" : "Record receipt"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Amount (outstanding {inr(outstanding)})</Label>
              <Input type="number" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} data-testid="bill-payment-amount-input" />
            </div>
            <div className="space-y-1.5">
              <Label>Mode</Label>
              <Select value={payMode} onValueChange={setPayMode}>
                <SelectTrigger data-testid="bill-payment-mode"><SelectValue>{titleize(payMode)}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="bank">Bank transfer</SelectItem><SelectItem value="cash">Cash</SelectItem><SelectItem value="adjustment">Adjustment</SelectItem></SelectContent>
              </Select>
            </div>
            <Button className="w-full" data-testid="bill-payment-submit"
              onClick={() => {
                if (!payOpen) return;
                const path = kind === "contractor" ? `${base}/${payOpen.bill.id}/payment` : `${base}/${payOpen.bill.id}/receipt`;
                run(() => apiPost(path, { amount: Number(payAmount), mode: payMode, date: new Date().toISOString().slice(0, 10), narration: "" }), `${kind === "contractor" ? "Payment" : "Receipt"} voucher posted`);
                setPayOpen(null);
              }}>
              <Wallet className="mr-1.5 h-4 w-4" /> Post voucher
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
