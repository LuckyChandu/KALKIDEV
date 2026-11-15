import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { apiGet } from "@/lib/api";
import { fmtMonth, inr, inrCompact, num, titleize } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { PackageX } from "lucide-react";
import { RaisePrButton } from "@/components/project/PurchaseRequests";
import { LoadingRows, PageHeader, Progress, StatCard, StatusBadge } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DashboardData, StockAlert } from "@/lib/types";

function StockAlerts() {
  const can = useHasPermission();
  const alerts = useQuery({
    queryKey: ["stock-alerts"],
    queryFn: () => apiGet<StockAlert[]>("/inventory/alerts"),
    enabled: can("inventory:read"),
    refetchInterval: 60_000,
  });
  const rows = alerts.data ?? [];
  if (!rows.length) return null;
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4" data-testid="dashboard-stock-alerts">
      <p className="flex items-center gap-1.5 text-sm font-bold text-red-800"><PackageX className="h-4 w-4" /> Material reorder alerts ({rows.length})</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {rows.map((r) => (
          <Link key={`${r.project_id}-${r.material_id}`} to={`/projects/${r.project_id}`} data-testid={`stock-alert-${r.material_id}`}
            className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs text-red-900 transition-colors duration-150 hover:bg-red-100">
            <span className="font-mono font-semibold">{r.project_code}</span> · {r.material_name} — {num(r.balance)} {r.unit} left (min {num(r.min_qty)})
            {r.open_pr_no ? <span className="ml-1.5 font-mono text-[10px] text-sky-700">{r.open_pr_no} open</span>
              : can("inventory:write") ? <span className="ml-1.5"><RaisePrButton projectId={r.project_id} materialId={r.material_id} shortfall={r.shortfall} testid={`dashboard-raise-pr-${r.material_id}`} /></span> : null}
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiGet<DashboardData>("/dashboard"),
    refetchInterval: 60_000,
  });

  if (isLoading) return <LoadingRows rows={8} />;

  // Static shell renders even if the backend is unreachable — only data regions degrade.
  const kpis = data?.kpis;
  const scurve = data?.scurve.map((s) => ({ ...s, label: fmtMonth(s.month) })) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive Dashboard"
        subtitle="Portfolio-wide financial and physical position"
      />
      <StockAlerts />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Projects" value={String(kpis?.total_projects ?? 0)} sub={`${kpis?.active_projects ?? 0} active · ${kpis?.completed_projects ?? 0} completed`} tone="sky" testid="kpi-projects" />
        <StatCard label="Approved Contract Value" value={inrCompact(kpis?.contract_value)} sub={`Estimated ${inrCompact(kpis?.estimated_value)}`} tone="slate" testid="kpi-contract-value" />
        <StatCard label="Work Executed" value={inrCompact(kpis?.executed_value)} sub={`Certified ${inrCompact(kpis?.certified_value)}`} tone="emerald" testid="kpi-executed" />
        <StatCard label="Payments Released" value={inrCompact(kpis?.payments_released)} sub={`Receivable ${inrCompact(kpis?.receivables)} · Payable ${inrCompact(kpis?.payables)}`} tone="amber" testid="kpi-payments" />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-lg border bg-white p-4 lg:col-span-3" data-testid="chart-scurve">
          <h3 className="font-heading text-sm font-bold">Progress S-Curve — planned vs executed vs certified</h3>
          <div className="mt-3 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={scurve} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => inrCompact(v)} />
                <Tooltip formatter={(value: number) => inr(value)} labelFormatter={(label: string) => String(label)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="planned" name="Planned (pro-rata)" stroke="#64748B" strokeDasharray="6 3" strokeWidth={1.5} dot={false} />
                <Line type="monotone" dataKey="executed" name="Executed (approved MB)" stroke="#0284C7" strokeWidth={2} />
                <Line type="monotone" dataKey="certified" name="Certified (RA bills)" stroke="#16A34A" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-lg border bg-white p-4 lg:col-span-2" data-testid="chart-bill-funnel">
          <h3 className="font-heading text-sm font-bold">Contractor bill funnel</h3>
          <p className="text-xs text-muted-foreground">{kpis?.bills_submitted ?? 0} in flight · {kpis?.bills_approved ?? 0} approved lifecycle</p>
          <div className="mt-3 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={Object.entries(data?.bill_status_counts ?? {}).map(([status, count]) => ({ status: titleize(status), count }))} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="status" tick={{ fontSize: 10 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(value: number) => String(value)} />
                <Bar dataKey="count" name="Bills" fill="#0284C7" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="rounded-lg border bg-white" data-testid="projects-table">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="font-heading text-sm font-bold">Projects</h3>
          <Link to="/projects"><Button size="sm" variant="outline" data-testid="dashboard-view-projects-button">View all</Button></Link>
        </div>
        <Table>
          <TableHeader>
            <TableRow className="bg-[#F1F5F9]">
              <TableHead>Project</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Contract Value</TableHead>
              <TableHead className="w-40">Physical</TableHead>
              <TableHead className="w-40">Financial</TableHead>
              <TableHead className="text-right">Receivable / Payable</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data?.projects ?? []).map((p) => (
              <TableRow key={p.id} className="hover:bg-slate-50">
                <TableCell>
                  <Link to={`/projects/${p.id}`} className="font-medium text-[#0284C7] hover:underline" data-testid={`dashboard-project-link-${p.code}`}>
                    {p.code} — {p.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">{p.client} · {p.contractor}</p>
                </TableCell>
                <TableCell><StatusBadge status={p.status} /></TableCell>
                <TableCell className="text-right font-mono tabular-nums">{inr(p.contract_value, false)}</TableCell>
                <TableCell><Progress pct={p.physical_pct} /></TableCell>
                <TableCell><Progress pct={p.financial_pct} /></TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">
                  {inrCompact(p.receivable)} / {inrCompact(p.payable)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
