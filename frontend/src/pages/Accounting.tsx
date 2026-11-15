import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { fmtDate, inr, inrCompact, titleize } from "@/lib/format";
import { LoadingRows, PageHeader, StatCard } from "@/components/erp";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import type { AccountingSummary, LedgerResponse, Voucher } from "@/lib/types";

export default function Accounting() {
  const [party, setParty] = useState("");
  const summary = useQuery({ queryKey: ["accounting-summary"], queryFn: () => apiGet<AccountingSummary>("/accounting/summary") });
  const vouchers = useQuery({ queryKey: ["vouchers", "all"], queryFn: () => apiGet<Voucher[]>("/accounting/vouchers") });
  const ledger = useQuery({
    queryKey: ["ledger", party],
    queryFn: () => apiGet<LedgerResponse>(`/accounting/ledger?party=${encodeURIComponent(party)}`),
    enabled: party.trim().length > 2,
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Accounting & Finance" subtitle="Vouchers, party ledgers, receivables and budget-vs-actual across the portfolio" />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Receivables" value={inrCompact(summary.data?.receivable)} sub="Certified client bills less receipts" tone="amber" testid="acc-receivable" />
        <StatCard label="Payables" value={inrCompact(summary.data?.payable)} sub="Certified contractor bills less payments" tone="sky" testid="acc-payable" />
        <StatCard label="Income (receipts head)" value={inrCompact(summary.data?.income)} sub={`Cash in ${inrCompact(summary.data?.cash_in)}`} tone="emerald" testid="acc-income" />
        <StatCard label="Expense (payments head)" value={inrCompact(summary.data?.expense)} sub={`Cash out ${inrCompact(summary.data?.cash_out)}`} tone="slate" testid="acc-expense" />
      </div>

      <div className="rounded-lg border bg-white" data-testid="budget-vs-actual">
        <div className="border-b px-4 py-3"><h3 className="font-heading text-sm font-bold">Budget vs actual</h3></div>
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Project</TableHead><TableHead className="text-right">Budget</TableHead><TableHead className="text-right">Actual (site vouchers)</TableHead><TableHead className="text-right">Variance</TableHead></TableRow></TableHeader>
          <TableBody>
            {(summary.data?.by_project ?? []).map((p) => (
              <TableRow key={p.project_id} data-testid={`budget-row-${p.code}`}>
                <TableCell className="text-xs font-medium">{p.code} — {p.name}</TableCell>
                <TableCell className="text-right font-mono tabular-nums">{inr(p.budget, false)}</TableCell>
                <TableCell className="text-right font-mono tabular-nums">{inr(p.actual, false)}</TableCell>
                <TableCell className="text-right font-mono tabular-nums">{inr(p.variance, false)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="rounded-lg border bg-white" data-testid="ledger-panel">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
          <h3 className="font-heading text-sm font-bold">Party ledger</h3>
          <Input className="w-72" placeholder="Type a party name (e.g. Sharma & Co)…" value={party} onChange={(e) => setParty(e.target.value)} data-testid="ledger-party-input" />
          {ledger.data ? <span className="text-xs text-muted-foreground">{ledger.data.entries.length} entries · closing <b className="font-mono">{inr(ledger.data.closing_balance)}</b></span> : null}
        </div>
        {ledger.data?.entries.length ? (
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Voucher</TableHead><TableHead>Date</TableHead><TableHead>Project</TableHead><TableHead>Narration</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
            <TableBody>
              {ledger.data.entries.map((e) => (
                <TableRow key={e.id} data-testid={`ledger-row-${e.voucher_no}`}>
                  <TableCell className="font-mono text-xs">{e.voucher_no}</TableCell>
                  <TableCell className="text-xs">{fmtDate(e.date)}</TableCell>
                  <TableCell className="max-w-48 truncate text-xs">{e.project_name}</TableCell>
                  <TableCell className="max-w-64 truncate text-xs">{e.narration}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{e.signed < 0 ? inr(-e.signed) : ""}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{e.signed > 0 ? inr(e.signed) : ""}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums font-semibold">{inr(e.balance)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : party.trim().length > 2 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground" data-testid="ledger-empty">No vouchers found for this party.</p>
        ) : null}
      </div>

      <div className="rounded-lg border bg-white" data-testid="vouchers-all">
        <div className="border-b px-4 py-3"><h3 className="font-heading text-sm font-bold">All vouchers</h3></div>
        {vouchers.isLoading ? <div className="p-4"><LoadingRows rows={6} /></div> : (
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Voucher</TableHead><TableHead>Type</TableHead><TableHead>Date</TableHead><TableHead>Party</TableHead><TableHead>Project</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
            <TableBody>
              {(vouchers.data ?? []).map((v) => (
                <TableRow key={v.id} data-testid={`voucher-all-row-${v.voucher_no}`}>
                  <TableCell className="font-mono text-xs font-semibold">{v.voucher_no}</TableCell>
                  <TableCell className="text-xs">{titleize(v.voucher_type)}</TableCell>
                  <TableCell className="text-xs">{fmtDate(v.date)}</TableCell>
                  <TableCell className="text-xs">{v.party}</TableCell>
                  <TableCell className="max-w-64 truncate text-xs">{v.project_name || "—"}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(v.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
