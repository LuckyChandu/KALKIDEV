import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Plus, Trash2 } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, inr, num } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { LoadingRows, PageHeader, StatCard, StatusBadge } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import StockTab from "@/components/project/StockTab";
import PurchaseRequests from "@/components/project/PurchaseRequests";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { GstInvoice, GstSummary, MasterRecord, Project } from "@/lib/types";

const RATES = ["0", "5", "12", "18", "28"].map((r) => ({ value: r, label: `${r}%` }));
type Line = { description: string; hsn: string; material_id: string; qty: string; unit: string; rate: string; gst_rate: string };
const LINE: Line = { description: "", hsn: "", material_id: "", qty: "", unit: "", rate: "", gst_rate: "18" };
const thisMonth = () => new Date().toISOString().slice(0, 7);

function NewInvoice({ projects, onDone }: { projects: Project[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ invoice_type: "purchase", project_id: "", invoice_no: "", date: "", party: "", party_gstin: "", interstate: false });
  const [lines, setLines] = useState<Line[]>([{ ...LINE }]);
  const mats = useQuery({ queryKey: ["master", "material"], queryFn: () => apiGet<MasterRecord[]>("/master?type=material&active_only=true"), enabled: open });
  const taxable = lines.reduce((s, l) => s + Number(l.qty) * Number(l.rate), 0);
  const tax = lines.reduce((s, l) => s + (Number(l.qty) * Number(l.rate) * Number(l.gst_rate)) / 100, 0);
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const save = useMutation({
    mutationFn: () => apiPost("/gst/invoices", { ...form, lines: lines.map((l) => ({ ...l, qty: Number(l.qty), rate: Number(l.rate), gst_rate: Number(l.gst_rate) })) }),
    onSuccess: () => { toast.success("Invoice recorded — GST register updated"); setOpen(false); setLines([{ ...LINE }]); setForm({ ...form, invoice_no: "", party: "", party_gstin: "" }); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" data-testid="gst-invoice-create-button" />}><Plus className="mr-1 h-3.5 w-3.5" /> Record invoice</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl" data-testid="gst-invoice-dialog">
        <DialogHeader><DialogTitle>Record GST invoice</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Pick label="Type" value={form.invoice_type} onChange={(v) => setForm({ ...form, invoice_type: v })} testid="gst-type-select"
            options={[{ value: "purchase", label: "Purchase (input credit)" }, { value: "sales", label: "Sales / RA bill (output)" }]} />
          <Pick label="Project" value={form.project_id} onChange={(v) => setForm({ ...form, project_id: v })} testid="gst-project-select"
            options={[{ value: "", label: "Head office / none" }, ...projects.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }))]} />
          <Field label="Invoice no." value={form.invoice_no} onChange={(v) => setForm({ ...form, invoice_no: v })} testid="gst-invoice-no-input" />
          <Field label="Invoice date" type="date" value={form.date} onChange={(v) => setForm({ ...form, date: v })} testid="gst-date-input" />
          <div className="col-span-2"><Field label={form.invoice_type === "purchase" ? "Supplier" : "Customer"} value={form.party} onChange={(v) => setForm({ ...form, party: v })} testid="gst-party-input" /></div>
          <Field label="Party GSTIN" value={form.party_gstin} placeholder="27ABCDE1234F1Z5" onChange={(v) => setForm({ ...form, party_gstin: v.toUpperCase() })} testid="gst-gstin-input" />
          <label className="flex items-end gap-2 pb-2 text-sm"><Checkbox checked={form.interstate} onCheckedChange={(c) => setForm({ ...form, interstate: !!c })} data-testid="gst-interstate-checkbox" /> Inter-state (IGST)</label>
        </div>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead className="min-w-48">Description</TableHead><TableHead className="w-24">HSN/SAC</TableHead><TableHead className="min-w-40">Stock material</TableHead><TableHead className="w-20">Qty</TableHead><TableHead className="w-20">Unit</TableHead><TableHead className="w-24">Rate</TableHead><TableHead className="w-24">GST</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {lines.map((l, i) => (
                <TableRow key={i}>
                  <TableCell><Input className="h-8" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} data-testid={`gst-line-desc-${i}`} /></TableCell>
                  <TableCell><Input className="h-8" value={l.hsn} onChange={(e) => setLine(i, { hsn: e.target.value })} data-testid={`gst-line-hsn-${i}`} /></TableCell>
                  <TableCell><Pick value={l.material_id} onChange={(v) => setLine(i, { material_id: v })} testid={`gst-line-material-${i}`} className=""
                    options={[{ value: "", label: "Not stocked" }, ...(mats.data ?? []).map((m) => ({ value: m.id, label: m.name }))]} /></TableCell>
                  <TableCell><Input className="h-8" type="number" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} data-testid={`gst-line-qty-${i}`} /></TableCell>
                  <TableCell><Input className="h-8" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} data-testid={`gst-line-unit-${i}`} /></TableCell>
                  <TableCell><Input className="h-8" type="number" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} data-testid={`gst-line-rate-${i}`} /></TableCell>
                  <TableCell><Pick value={l.gst_rate} onChange={(v) => setLine(i, { gst_rate: v })} testid={`gst-line-rate-select-${i}`} options={RATES} className="" /></TableCell>
                  <TableCell>{lines.length > 1 ? <Button size="xs" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))} data-testid={`gst-line-remove-${i}`}><Trash2 className="h-3.5 w-3.5" /></Button> : null}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="outline" onClick={() => setLines([...lines, { ...LINE }])} data-testid="gst-line-add">Add line</Button>
          <p className="text-sm" data-testid="gst-invoice-preview">Taxable <b className="font-mono">{inr(taxable)}</b> · {form.interstate ? "IGST" : "CGST+SGST"} <b className="font-mono">{inr(tax)}</b> · Total <b className="font-mono">{inr(taxable + tax)}</b></p>
          <Button disabled={save.isPending} onClick={() => save.mutate()} data-testid="gst-invoice-submit">Save invoice</Button>
        </div>
        {form.invoice_type === "purchase" ? <p className="text-xs text-muted-foreground">Lines linked to a stock material are received into the selected project's stock automatically.</p> : null}
      </DialogContent>
    </Dialog>
  );
}

function Register({ rows }: { rows: GstInvoice[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-white">
      <Table>
        <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Invoice</TableHead><TableHead>Type</TableHead><TableHead>Date</TableHead><TableHead>Party / GSTIN</TableHead><TableHead>Project</TableHead><TableHead className="text-right">Taxable</TableHead><TableHead className="text-right">CGST</TableHead><TableHead className="text-right">SGST</TableHead><TableHead className="text-right">IGST</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id} data-testid={`gst-row-${r.invoice_no}`}>
              <TableCell className="font-mono text-xs font-semibold">{r.invoice_no}</TableCell>
              <TableCell><StatusBadge status={r.invoice_type} /></TableCell>
              <TableCell className="whitespace-nowrap text-xs">{fmtDate(r.date)}</TableCell>
              <TableCell className="text-xs"><p>{r.party}</p><p className="font-mono text-[11px] text-muted-foreground">{r.party_gstin || "Unregistered"}</p></TableCell>
              <TableCell className="max-w-40 truncate text-xs">{r.project_name || "—"}</TableCell>
              <TableCell className="text-right font-mono text-xs">{inr(r.taxable)}</TableCell>
              <TableCell className="text-right font-mono text-xs">{inr(r.cgst)}</TableCell>
              <TableCell className="text-right font-mono text-xs">{inr(r.sgst)}</TableCell>
              <TableCell className="text-right font-mono text-xs">{inr(r.igst)}</TableCell>
              <TableCell className="text-right font-mono text-xs font-semibold">{inr(r.total)}</TableCell>
            </TableRow>
          ))}
          {!rows.length ? <TableRow><TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">No invoices for this period.</TableCell></TableRow> : null}
        </TableBody>
      </Table>
    </div>
  );
}

export default function Gst() {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [month, setMonth] = useState(thisMonth());
  const [stockProject, setStockProject] = useState("");
  const invoices = useQuery({ queryKey: ["gst-invoices", month], queryFn: () => apiGet<GstInvoice[]>(`/gst/invoices?month=${month}`) });
  const summary = useQuery({ queryKey: ["gst-summary", month], queryFn: () => apiGet<GstSummary>(`/gst/summary?month=${month}`) });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => apiGet<{ project: Project }[]>("/projects") });
  const plist = (projects.data ?? []).map((p) => p.project);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["gst-invoices"] });
    qc.invalidateQueries({ queryKey: ["gst-summary"] });
    qc.invalidateQueries({ queryKey: ["stock"] });
    qc.invalidateQueries({ queryKey: ["stock-moves"] });
  };
  const s = summary.data;
  const rows = invoices.data ?? [];
  const pid = stockProject || plist[0]?.id || "";

  return (
    <div className="space-y-6">
      <PageHeader title="GST & Inventory" subtitle="Purchase & sales invoices, automatic GST registers, GSTR-1 / GSTR-3B summaries and site stock."
        actions={<>
          <div className="flex items-center gap-2"><Label className="text-xs">Period</Label><Input type="month" className="h-8 w-40" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="gst-month-input" /></div>
          <a href={`/api/gst/export.xlsx?month=${month}`} data-testid="gst-export-link"><Button size="sm" variant="outline"><Download className="mr-1 h-3.5 w-3.5" /> GST Excel</Button></a>
          {can("gst:write") ? <NewInvoice projects={plist} onDone={refresh} /> : null}
        </>} />

      {s ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Output tax (sales)" value={inr(s.output.total_tax)} sub={`${s.output.count} invoices · taxable ${inr(s.output.taxable)}`} tone="emerald" testid="gst-stat-output" />
          <StatCard label="Input tax credit" value={inr(s.itc.total_tax)} sub={`${s.itc.count} purchase invoices`} tone="sky" testid="gst-stat-itc" />
          <StatCard label="Net GST payable" value={inr(s.net_payable.total)} sub={`CGST ${inr(s.net_payable.cgst)} · SGST ${inr(s.net_payable.sgst)} · IGST ${inr(s.net_payable.igst)}`} tone="amber" testid="gst-stat-net" />
          <StatCard label="ITC carried forward" value={inr(s.itc_carry_forward.cgst + s.itc_carry_forward.sgst + s.itc_carry_forward.igst)} testid="gst-stat-carry" />
        </div>
      ) : <LoadingRows rows={2} />}

      <Tabs defaultValue="all">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="all" data-testid="gst-tab-all">All invoices</TabsTrigger>
          <TabsTrigger value="sales" data-testid="gst-tab-sales">Sales register (GSTR-1)</TabsTrigger>
          <TabsTrigger value="purchase" data-testid="gst-tab-purchase">Purchase register (ITC)</TabsTrigger>
          <TabsTrigger value="3b" data-testid="gst-tab-3b">GSTR-3B summary</TabsTrigger>
          <TabsTrigger value="stock" data-testid="gst-tab-stock">Inventory</TabsTrigger>
          <TabsTrigger value="prs" data-testid="gst-tab-prs">Purchase requests</TabsTrigger>
        </TabsList>
        <TabsContent value="prs"><PurchaseRequests /></TabsContent>
        <TabsContent value="all">{invoices.isLoading ? <LoadingRows /> : <Register rows={rows} />}</TabsContent>
        <TabsContent value="sales"><Register rows={rows.filter((r) => r.invoice_type === "sales")} /></TabsContent>
        <TabsContent value="purchase"><Register rows={rows.filter((r) => r.invoice_type === "purchase")} /></TabsContent>
        <TabsContent value="3b">
          {s ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="overflow-x-auto rounded-lg border bg-white" data-testid="gst-3b-table">
                <Table>
                  <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Head</TableHead><TableHead className="text-right">CGST</TableHead><TableHead className="text-right">SGST</TableHead><TableHead className="text-right">IGST</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {([["3.1 Outward taxable supplies", s.output], ["4. Eligible ITC", s.itc], ["Net tax payable", s.net_payable], ["ITC carried forward", s.itc_carry_forward]] as const).map(([h, v]) => (
                      <TableRow key={h}><TableCell className="text-xs font-medium">{h}</TableCell><TableCell className="text-right font-mono text-xs">{inr(v.cgst)}</TableCell><TableCell className="text-right font-mono text-xs">{inr(v.sgst)}</TableCell><TableCell className="text-right font-mono text-xs">{inr(v.igst)}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="overflow-x-auto rounded-lg border bg-white">
                <Table>
                  <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Sales by GST rate</TableHead><TableHead className="text-right">Taxable</TableHead><TableHead className="text-right">Tax</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {s.sales_by_rate.map((r) => <TableRow key={r.gst_rate}><TableCell className="text-xs">{num(r.gst_rate, 0)}%</TableCell><TableCell className="text-right font-mono text-xs">{inr(r.taxable)}</TableCell><TableCell className="text-right font-mono text-xs">{inr(r.tax)}</TableCell></TableRow>)}
                    {!s.sales_by_rate.length ? <TableRow><TableCell colSpan={3} className="py-6 text-center text-xs text-muted-foreground">No sales this period.</TableCell></TableRow> : null}
                  </TableBody>
                </Table>
              </div>
            </div>
          ) : null}
        </TabsContent>
        <TabsContent value="stock">
          <div className="mb-3 w-80"><Pick label="Project" value={pid} onChange={setStockProject} testid="gst-stock-project-select" options={plist.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }))} /></div>
          {pid ? <StockTab key={pid} projectId={pid} can={can} /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
