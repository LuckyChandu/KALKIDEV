import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, Calculator, CheckCircle2, FileDown, FileSpreadsheet, Loader2, Plus, Trash2 } from "lucide-react";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/api";
import { inr, num, titleize } from "@/lib/format";
import { Empty, Money, StatusBadge } from "@/components/erp";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { Estimate, EstimateCompare, EstimateItem, RateComponent, ReferenceItem } from "@/lib/types";

const ESTIMATE_TYPES = ["detailed", "preliminary", "revised", "supplementary", "technical_sanction", "admin_approval", "variation", "extra"];
const COMPONENT_CATEGORIES = ["material", "labour", "equipment", "transport", "lead_lift", "other"];

interface DraftItem {
  department_item_code: string;
  sor_ref: string;
  description: string;
  unit: string;
  length: string;
  breadth: string;
  height_depth: string;
  nos: string;
  calculated_qty: string;
  approved_rate: string;
  rate_source: string;
  remarks: string;
  doc_ref: string;
}

const EMPTY_ITEM: DraftItem = {
  department_item_code: "", sor_ref: "", description: "", unit: "", length: "", breadth: "",
  height_depth: "", nos: "1", calculated_qty: "", approved_rate: "", rate_source: "SOR", remarks: "", doc_ref: "",
};

export default function BoqTab({ projectId, department = "", can }: { projectId: string; department?: string; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const estimates = useQuery({
    queryKey: ["estimates", projectId],
    queryFn: () => apiGet<Estimate[]>(`/estimates?project_id=${projectId}`),
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newType, setNewType] = useState("detailed");
  const [newTitle, setNewTitle] = useState("");
  const [itemDialog, setItemDialog] = useState<{ mode: "add" } | { mode: "edit"; item: EstimateItem } | null>(null);
  const [form, setForm] = useState<DraftItem>({ ...EMPTY_ITEM });
  const [refSearch, setRefSearch] = useState("");
  const [raItem, setRaItem] = useState<EstimateItem | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const compare = useQuery({
    queryKey: ["estimate-compare", compareId],
    queryFn: () => apiGet<EstimateCompare>(`/estimates/${compareId}/compare`),
    enabled: !!compareId,
  });

  const selected = estimates.data?.find((e) => e.id === selectedId) ?? null;
  const refs = useQuery({
    queryKey: ["references", refSearch, department],
    queryFn: () => apiGet<ReferenceItem[]>(`/references?search=${encodeURIComponent(refSearch)}&department=${encodeURIComponent(department)}`),
    enabled: itemDialog !== null,
  });
  const [delEst, setDelEst] = useState<Estimate | null>(null);
  const [delToken, setDelToken] = useState("");
  const [issuedToken, setIssuedToken] = useState("");

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["estimates", projectId] });
    qc.invalidateQueries({ queryKey: ["project", projectId] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["approvals"] });
  };

  const run = (fn: () => Promise<unknown>, msg: string) =>
    fn().then(() => { toast.success(msg); invalidate(); }).catch((e: Error) => toast.error(e.message));

  const createEstimate = () =>
    run(async () => {
      await apiPost("/estimates", { project_id: projectId, type: newType, title: newTitle, contingency_pct: 3 });
      setCreateOpen(false);
      setNewTitle("");
    }, "Estimate created — add items from the SOR library");

  const openAdd = () => {
    setForm({ ...EMPTY_ITEM });
    setRefSearch("");
    setItemDialog({ mode: "add" });
  };
  const openEdit = (item: EstimateItem) => {
    setForm({
      department_item_code: item.department_item_code, sor_ref: item.sor_ref, description: item.description,
      unit: item.unit, length: String(item.length || ""), breadth: String(item.breadth || ""),
      height_depth: String(item.height_depth || ""), nos: String(item.nos || 1),
      calculated_qty: String(item.calculated_qty || ""), approved_rate: String(item.approved_rate || ""),
      rate_source: item.rate_source, remarks: item.remarks, doc_ref: item.doc_ref,
    });
    setRefSearch("");
    setItemDialog({ mode: "edit", item });
  };

  const hasDims = Number(form.length) > 0 || Number(form.breadth) > 0 || Number(form.height_depth) > 0;
  const previewQty = hasDims
    ? Number(form.length) * Number(form.breadth) * Number(form.height_depth) * (Number(form.nos) || 1)
    : Number(form.calculated_qty) || 0;
  const previewAmount = previewQty * (Number(form.approved_rate) || 0);

  const saveItem = () => {
    if (!form.description.trim() || !form.unit.trim()) { toast.error("Description and unit are required"); return; }
    const payload = {
      department_item_code: form.department_item_code, sor_ref: form.sor_ref, description: form.description,
      specification: "", unit: form.unit, length: Number(form.length) || 0, breadth: Number(form.breadth) || 0,
      height_depth: Number(form.height_depth) || 0, nos: Number(form.nos) || 1,
      calculated_qty: hasDims ? undefined : Number(form.calculated_qty) || 0,
      approved_rate: Number(form.approved_rate) || 0, rate_source: form.rate_source,
      remarks: form.remarks, doc_ref: form.doc_ref,
    };
    if (itemDialog?.mode === "edit") {
      run(() => apiPatch(`/estimates/${selectedId}/items/${itemDialog.item.id}`, payload), "Item updated");
    } else {
      run(() => apiPost(`/estimates/${selectedId}/items`, payload), "Item added");
    }
    setItemDialog(null);
  };

  const workflow = (est: Estimate) => {
    const actions: { label: string; testid: string; onClick: () => void; variant: "default" | "outline" }[] = [];
    if (est.status === "draft" || est.status === "rejected") {
      if (can("estimate:write")) actions.push({ label: "Submit for verification", testid: `estimate-submit-${est.id}`, onClick: () => run(() => apiPost(`/estimates/${est.id}/submit`), "Submitted for verification"), variant: "default" });
      if (can("estimate:verify") && est.submitted_by && est.submitted_by !== undefined) { /* verification happens after submit */ }
    }
    if (est.status === "pending_verification" && can("estimate:verify")) {
      actions.push({ label: "Verify", testid: `estimate-verify-${est.id}`, onClick: () => run(() => apiPost(`/estimates/${est.id}/verify`), "Verified"), variant: "default" });
      actions.push({ label: "Return", testid: `estimate-return-${est.id}`, onClick: () => run(() => apiPost(`/estimates/${est.id}/reject?note=${encodeURIComponent("Returned by AE")}`), "Returned"), variant: "outline" });
    }
    if (est.status === "verified" && can("estimate:approve")) {
      actions.push({ label: "Approve & sync BOQ", testid: `estimate-approve-${est.id}`, onClick: () => run(() => apiPost(`/estimates/${est.id}/approve`), "Approved — BOQ synced"), variant: "default" });
    }
    if (est.status === "approved" && can("estimate:write")) {
      actions.push({ label: "Revise", testid: `estimate-revise-${est.id}`, onClick: () => run(() => apiPost(`/estimates/${est.id}/revise`), `Revised estimate v${est.version + 1} created as draft`), variant: "outline" });
    }
    if (est.parent_estimate_id) {
      actions.push({ label: `Compare with v${est.version - 1}`, testid: `estimate-compare-${est.id}`, onClick: () => setCompareId(est.id), variant: "outline" });
    }
    if (["draft", "rejected", "pending_verification", "verified"].includes(est.status) && can("estimate:write")) {
      actions.push({ label: "Delete", testid: `estimate-delete-${est.id}`, onClick: () => { setDelEst(est); setDelToken(""); setIssuedToken(""); }, variant: "outline" });
    }
    return actions;
  };

  // ---- rate analysis state (per item)
  const [raComps, setRaComps] = useState<RateComponent[]>([]);
  const [raPct, setRaPct] = useState({ wastage: 0, royalty: 0, transport: 0, loading: 0, overhead: 10, profit: 10, tax: 18, cess: 0 });

  const openRa = (item: EstimateItem) => {
    setRaItem(item);
    setRaComps([{ category: "material", description: "", unit: "", qty: 0, rate: 0, amount: 0 }]);
    setRaPct({ wastage: 0, royalty: 0, transport: 0, loading: 0, overhead: 10, profit: 10, tax: 18, cess: 0 });
  };
  const raTotals = (() => {
    const sumCat = (c: string) => raComps.filter((x) => x.category === c).reduce((s, x) => s + x.qty * x.rate, 0);
    const material = sumCat("material");
    const other = sumCat("transport") + sumCat("lead_lift") + sumCat("other") + Number(raPct.royalty) + Number(raPct.transport) + Number(raPct.loading);
    const cost = material * (1 + Number(raPct.wastage) / 100) + sumCat("labour") + sumCat("equipment") + other;
    const taxable = cost * (1 + Number(raPct.overhead) / 100 + Number(raPct.profit) / 100);
    return { material, cost, rate: taxable * (1 + Number(raPct.tax) / 100 + Number(raPct.cess) / 100) };
  })();

  const saveRa = async (apply: boolean) => {
    if (!raItem) return;
    try {
      const ra = await apiPost<{ id: string }>("/rate-analysis", {
        project_id: projectId, estimate_item_id: raItem.id, title: `Rate Analysis — ${raItem.description.slice(0, 60)}`,
        unit: raItem.unit,
        components: raComps.filter((c) => c.description.trim()),
        wastage_pct: Number(raPct.wastage), royalty: Number(raPct.royalty), transport: Number(raPct.transport),
        loading_unloading: Number(raPct.loading), overhead_pct: Number(raPct.overhead), profit_pct: Number(raPct.profit),
        tax_pct: Number(raPct.tax), cess_pct: Number(raPct.cess),
      });
      if (apply) {
        await apiPost(`/rate-analysis/${ra.id}/apply?estimate_item_id=${raItem.id}`);
        toast.success(`Rate ${inr(raTotals.rate)} applied to item ${raItem.serial_no}`);
      } else {
        toast.success("Rate analysis saved");
      }
      setRaItem(null);
      invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {can("estimate:write") && (
          <Button data-testid="estimate-create-button" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> New estimate
          </Button>
        )}
        {selected && (
          <>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/estimate/${selected.id}?format=pdf`} target="_blank" rel="noreferrer" data-testid="estimate-export-pdf">
              <FileDown className="mr-1 h-3.5 w-3.5" /> PDF
            </a>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/estimate/${selected.id}?format=xlsx`} target="_blank" rel="noreferrer" data-testid="estimate-export-xlsx">
              <FileSpreadsheet className="mr-1 h-3.5 w-3.5" /> Excel
            </a>
          </>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md" data-testid="estimate-create-dialog">
          <DialogHeader><DialogTitle>New estimate</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={newType} onValueChange={setNewType}>
                <SelectTrigger data-testid="estimate-type-select"><SelectValue>{titleize(newType)}</SelectValue></SelectTrigger>
                <SelectContent>{ESTIMATE_TYPES.map((t) => <SelectItem key={t} value={t}>{titleize(t)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="est-title">Title</Label>
              <Input id="est-title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} data-testid="estimate-title-input" placeholder="e.g. Detailed Estimate — Civil Works" />
            </div>
            <Button className="w-full" onClick={createEstimate} data-testid="estimate-create-submit">Create</Button>
          </div>
        </DialogContent>
      </Dialog>

      {estimates.isLoading ? <Empty label="Loading estimates…" /> : !estimates.data?.length ? (
        <Empty label="No estimates yet" hint="Create a detailed estimate, add items from the SOR library, then submit it through verification to approval — approval materialises the BOQ." />
      ) : (
        <div className="space-y-3">
          {estimates.data.map((est) => (
            <div key={est.id} className="rounded-lg border bg-white" data-testid={`estimate-card-${est.estimate_no}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <div className="cursor-pointer" onClick={() => setSelectedId(selectedId === est.id ? null : est.id)} data-testid={`estimate-toggle-${est.id}`}>
                  <p className="font-heading text-sm font-bold">{est.estimate_no} · {est.title}</p>
                  <p className="text-xs text-muted-foreground">{titleize(est.type)} · v{est.version} · {est.items.length} items</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={est.status} />
                  <Money value={est.grand_total} className="text-sm font-semibold" />
                  {workflow(est).map((a) => (
                    <Button key={a.testid} size="sm" variant={a.variant} data-testid={a.testid} onClick={a.onClick}>{a.label}</Button>
                  ))}
                </div>
              </div>
              {selectedId === est.id && (
                <div className="p-4">
                  {est.status === "rejected" && est.rejection_note ? (
                    <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" data-testid="estimate-rejection-note">Returned: {est.rejection_note}</p>
                  ) : null}
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-[#F1F5F9]">
                        <TableHead>#</TableHead><TableHead>Code</TableHead><TableHead>Description</TableHead>
                        <TableHead>Unit</TableHead><TableHead className="text-right">L×B×D×N</TableHead>
                        <TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead>
                        <TableHead>Source</TableHead><TableHead className="text-right">Amount</TableHead>
                        {(est.status === "draft" || est.status === "rejected") && <TableHead />}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {est.items.map((it) => (
                        <TableRow key={it.id} data-testid={`estimate-item-row-${it.serial_no}`}>
                          <TableCell className="font-mono">{it.serial_no}</TableCell>
                          <TableCell className="font-mono text-xs">{it.department_item_code || it.sor_ref || "—"}</TableCell>
                          <TableCell className="max-w-72 text-xs">{it.description}{it.doc_ref ? <Badge variant="outline" className="ml-1.5 border-sky-200 bg-[#F0F9FF] text-[10px] text-[#0C4A6E]">{it.doc_ref}</Badge> : null}</TableCell>
                          <TableCell className="text-xs">{it.unit}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {it.length || it.breadth || it.height_depth ? `${num(it.length, 2)}×${num(it.breadth, 2)}×${num(it.height_depth, 2)}×${num(it.nos, 0)}` : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">{num(it.calculated_qty)}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">{inr(it.approved_rate)}</TableCell>
                          <TableCell className="text-xs">{it.rate_source}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">{inr(it.amount)}</TableCell>
                          {(est.status === "draft" || est.status === "rejected") && can("estimate:write") && (
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                <Button size="icon-xs" variant="ghost" data-testid={`item-ra-${it.serial_no}`} title="Rate analysis" onClick={() => openRa(it)}><Calculator className="h-3.5 w-3.5" /></Button>
                                <Button size="icon-xs" variant="ghost" data-testid={`item-edit-${it.serial_no}`} onClick={() => openEdit(it)}><BookOpen className="h-3.5 w-3.5" /></Button>
                                <Button size="icon-xs" variant="ghost" data-testid={`item-delete-${it.serial_no}`} onClick={() => run(() => apiDelete(`/estimates/${est.id}/items/${it.id}`), "Item removed")}><Trash2 className="h-3.5 w-3.5" /></Button>
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="mt-3 flex flex-wrap justify-end gap-6 border-t pt-3 text-sm">
                    <span>Subtotal <Money value={est.subtotal} className="font-semibold" /></span>
                    <span>Contingencies ({est.contingency_pct}%) <Money value={est.contingency} /></span>
                    <span className="font-semibold">Grand total <Money value={est.grand_total} className="text-[#0284C7]" /></span>
                  </div>
                  {(est.status === "draft" || est.status === "rejected") && can("estimate:write") && (
                    <Button size="sm" variant="outline" className="mt-3" data-testid="estimate-add-item-button" onClick={openAdd}>
                      <Plus className="mr-1 h-3.5 w-3.5" /> Add item
                    </Button>
                  )}
                  {est.history?.length ? (
                    <div className="mt-4 rounded-md border bg-[#F8FAFC] p-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Audit trail</p>
                      <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                        {est.history.map((h, i) => <li key={i} data-testid="estimate-history-entry">{titleize(h.action)} — {h.by} · {new Date(h.at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}{h.note ? ` · ${h.note}` : ""}</li>)}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* add / edit item */}
      <Dialog open={itemDialog !== null} onOpenChange={(o) => !o && setItemDialog(null)}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-2xl" data-testid="estimate-item-dialog">
          <DialogHeader><DialogTitle>{itemDialog?.mode === "edit" ? "Edit item" : "Add estimate item"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="rounded-md border p-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pick from SOR / DSR library (optional)</p>
              <Input className="mt-1.5" placeholder="Search descriptions, item codes…" value={refSearch} onChange={(e) => setRefSearch(e.target.value)} data-testid="sor-search-input" />
              <div className="mt-2 max-h-36 space-y-1 overflow-auto">
                {refs.data?.slice(0, 30).map((r) => (
                  <button key={r.id} disabled={r.is_heading} className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-[#E0F2FE] disabled:cursor-default disabled:font-semibold disabled:text-slate-500 disabled:hover:bg-transparent" data-testid={`sor-option-${r.id}`}
                    onClick={() => setForm((f) => ({ ...f, department_item_code: r.item_code, description: r.full_description || r.description, unit: r.unit, approved_rate: String(r.base_rate), sor_ref: `${r.source} ${r.item_code}` }))}>
                    <span className="font-mono">[{r.item_code}]</span> {r.full_description || r.description} {r.is_heading ? "· (parent heading)" : <>· {r.unit} · <span className="font-mono">{inr(r.base_rate)}</span></>}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5 sm:col-span-2"><Label>Description *</Label><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} data-testid="item-description-input" /></div>
              <div className="space-y-1.5"><Label>Unit *</Label><Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} data-testid="item-unit-input" placeholder="cum / sqm / MT" /></div>
              <div className="space-y-1.5"><Label>Dept. item code</Label><Input value={form.department_item_code} onChange={(e) => setForm({ ...form, department_item_code: e.target.value })} data-testid="item-code-input" /></div>
              <div className="space-y-1.5"><Label>Length (m)</Label><Input type="number" value={form.length} onChange={(e) => setForm({ ...form, length: e.target.value })} data-testid="item-length-input" /></div>
              <div className="space-y-1.5"><Label>Breadth (m)</Label><Input type="number" value={form.breadth} onChange={(e) => setForm({ ...form, breadth: e.target.value })} data-testid="item-breadth-input" /></div>
              <div className="space-y-1.5"><Label>Height/Depth (m)</Label><Input type="number" value={form.height_depth} onChange={(e) => setForm({ ...form, height_depth: e.target.value })} data-testid="item-depth-input" /></div>
              <div className="space-y-1.5"><Label>Nos</Label><Input type="number" value={form.nos} onChange={(e) => setForm({ ...form, nos: e.target.value })} data-testid="item-nos-input" /></div>
              <div className="space-y-1.5"><Label>{hasDims ? "Qty (L×B×D×N)" : "Direct qty"}</Label><Input type="number" disabled={hasDims} value={hasDims ? String(previewQty) : form.calculated_qty} onChange={(e) => setForm({ ...form, calculated_qty: e.target.value })} data-testid="item-qty-input" /></div>
              <div className="space-y-1.5"><Label>Approved rate (₹)</Label><Input type="number" value={form.approved_rate} onChange={(e) => setForm({ ...form, approved_rate: e.target.value })} data-testid="item-rate-input" /></div>
              <div className="space-y-1.5"><Label>Source reference</Label><Input value={form.doc_ref} onChange={(e) => setForm({ ...form, doc_ref: e.target.value })} data-testid="item-docref-input" placeholder="e.g. Verified: tender Sl.3" /></div>
            </div>
            <div className="flex items-center justify-between rounded-md border bg-[#F8FAFC] px-3 py-2">
              <span className="text-xs text-muted-foreground">Line amount</span>
              <Money value={previewAmount} className="font-semibold flash-cell" />
            </div>
            <Button className="w-full" onClick={saveItem} data-testid="item-save-button">Save item</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* version comparison */}
      <Dialog open={compareId !== null} onOpenChange={(o) => !o && setCompareId(null)}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-4xl" data-testid="estimate-compare-dialog">
          <DialogHeader>
            <DialogTitle>
              {compare.data ? `${compare.data.old.estimate_no} (v${compare.data.old.version}) → ${compare.data.new.estimate_no} (v${compare.data.new.version})` : "Comparing versions…"}
            </DialogTitle>
          </DialogHeader>
          {compare.data && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/revision/${compareId}?format=pdf`} target="_blank" rel="noreferrer" data-testid="revision-export-pdf"><FileDown className="mr-1 h-3.5 w-3.5" /> Revision BOQ PDF</a>
                <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/revision/${compareId}?format=xlsx`} target="_blank" rel="noreferrer" data-testid="revision-export-xlsx"><FileSpreadsheet className="mr-1 h-3.5 w-3.5" /> Revision BOQ Excel</a>
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Original total</p><Money value={compare.data.old.grand_total} className="font-semibold" /></div>
                <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Revised total</p><Money value={compare.data.new.grand_total} className="font-semibold" /></div>
                <div className={`rounded-md border p-3 ${compare.data.diff_total >= 0 ? "bg-amber-50" : "bg-emerald-50"}`} data-testid="compare-diff-total">
                  <p className="text-xs text-muted-foreground">Difference</p><Money value={compare.data.diff_total} className="font-bold" />
                </div>
              </div>
              <Table>
                <TableHeader>
                  <TableRow className="bg-[#F1F5F9]">
                    <TableHead>Item</TableHead><TableHead>Change</TableHead>
                    <TableHead className="text-right">Old qty</TableHead><TableHead className="text-right">New qty</TableHead>
                    <TableHead className="text-right">Old rate</TableHead><TableHead className="text-right">New rate</TableHead>
                    <TableHead className="text-right">Δ Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {compare.data.rows.map((r) => (
                    <TableRow key={r.item_id} className={r.change === "same" ? "" : r.change === "added" ? "bg-emerald-50/60" : r.change === "removed" ? "bg-red-50/60" : "bg-amber-50/60"} data-testid={`compare-row-${r.change}`}>
                      <TableCell className="max-w-72 text-xs">{r.item_code ? `[${r.item_code}] ` : ""}{r.description}</TableCell>
                      <TableCell><Badge variant="outline">{titleize(r.change)}</Badge></TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{num(r.old_qty)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{num(r.new_qty)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{inr(r.old_rate)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{inr(r.new_rate)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums font-semibold">{inr(r.diff_amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* secure deletion */}
      <Dialog open={delEst !== null} onOpenChange={(o) => !o && setDelEst(null)}>
        <DialogContent className="sm:max-w-md" data-testid="estimate-delete-dialog">
          <DialogHeader><DialogTitle>Delete {delEst?.estimate_no}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Deletion needs a one-time authorization token issued by an administrator. Deleted estimates can be rolled back by an administrator; every step is audited.</p>
            {can("user:manage") && (
              <div className="rounded-md border bg-[#F8FAFC] p-3">
                <Button size="sm" variant="outline" data-testid="estimate-issue-token-button"
                  onClick={() => delEst && apiPost<{ token: string }>(`/estimates/${delEst.id}/delete-token`).then((t) => { setIssuedToken(t.token); setDelToken(t.token); toast.success("Token issued"); }).catch((e: Error) => toast.error(e.message))}>
                  Issue authorization token
                </Button>
                {issuedToken ? <p className="mt-2 font-mono text-sm font-bold" data-testid="estimate-issued-token">{issuedToken}</p> : null}
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Authorization token</Label>
              <Input value={delToken} onChange={(e) => setDelToken(e.target.value)} placeholder="DEL-XXXXXXXX" data-testid="estimate-delete-token-input" />
            </div>
            <Button variant="destructive" className="w-full" disabled={!delToken.trim()} data-testid="estimate-delete-confirm"
              onClick={() => delEst && run(async () => { await apiPost(`/estimates/${delEst.id}/delete?token=${encodeURIComponent(delToken.trim())}`); setDelEst(null); }, "Estimate deleted (recoverable by admin)")}>
              Delete estimate
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* rate analysis */}
      <Dialog open={raItem !== null} onOpenChange={(o) => !o && setRaItem(null)}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-3xl" data-testid="rate-analysis-dialog">
          <DialogHeader><DialogTitle>Rate analysis — {raItem?.description.slice(0, 60)}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F1F5F9]">
                  <TableHead>Category</TableHead><TableHead>Component</TableHead><TableHead>Unit</TableHead>
                  <TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {raComps.map((c, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Select value={c.category} onValueChange={(v) => setRaComps((cs) => cs.map((x, j) => j === i ? { ...x, category: v } : x))}>
                        <SelectTrigger size="sm" data-testid={`ra-category-${i}`}><SelectValue>{titleize(c.category)}</SelectValue></SelectTrigger>
                        <SelectContent>{COMPONENT_CATEGORIES.map((k) => <SelectItem key={k} value={k}>{titleize(k)}</SelectItem>)}</SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell><Input className="w-44" value={c.description} onChange={(e) => setRaComps((cs) => cs.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} data-testid={`ra-desc-${i}`} /></TableCell>
                    <TableCell><Input className="w-16" value={c.unit} onChange={(e) => setRaComps((cs) => cs.map((x, j) => j === i ? { ...x, unit: e.target.value } : x))} data-testid={`ra-unit-${i}`} /></TableCell>
                    <TableCell><Input className="w-20 text-right" type="number" value={c.qty} onChange={(e) => setRaComps((cs) => cs.map((x, j) => j === i ? { ...x, qty: Number(e.target.value) } : x))} data-testid={`ra-qty-${i}`} /></TableCell>
                    <TableCell><Input className="w-24 text-right" type="number" value={c.rate} onChange={(e) => setRaComps((cs) => cs.map((x, j) => j === i ? { ...x, rate: Number(e.target.value) } : x))} data-testid={`ra-rate-${i}`} /></TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{inr(c.qty * c.rate)}</TableCell>
                    <TableCell><Button size="icon-xs" variant="ghost" data-testid={`ra-remove-${i}`} onClick={() => setRaComps((cs) => cs.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Button size="sm" variant="outline" data-testid="ra-add-component" onClick={() => setRaComps((cs) => [...cs, { category: "labour", description: "", unit: "", qty: 0, rate: 0, amount: 0 }])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Component
            </Button>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([["wastage", "Wastage %", 0], ["royalty", "Royalty ₹", 0], ["transport", "Transport ₹", 0], ["loading", "Loading/unloading ₹", 0], ["overhead", "Overhead %", 10], ["profit", "Contractor profit %", 10], ["tax", "GST %", 18], ["cess", "Cess %", 0]] as const).map(([k, label, def]) => (
                <div key={k} className="space-y-1">
                  <Label className="text-xs">{label}</Label>
                  <Input type="number" value={raPct[k]} onChange={(e) => setRaPct((p) => ({ ...p, [k]: e.target.value }))} data-testid={`ra-${k}-input`} />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between rounded-md border bg-[#E0F2FE] px-3 py-2">
              <span className="text-sm font-medium">Computed rate / {raItem?.unit}</span>
              <Money value={raTotals.rate} className="text-base font-bold" />
            </div>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => saveRa(true)} data-testid="ra-save-apply-button"><CheckCircle2 className="mr-1.5 h-4 w-4" /> Save & apply to item</Button>
              <Button variant="outline" onClick={() => saveRa(false)} data-testid="ra-save-button">Save only</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
