import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Loader2, Plus, Upload } from "lucide-react";
import { apiGet, apiPost, apiPatch, apiUpload } from "@/lib/api";
import { inr, titleize } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { Empty, LoadingRows, PageHeader } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ReferenceItem } from "@/lib/types";
import SorTools from "@/components/SorTools";

export default function References() {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importSource, setImportSource] = useState("Imported Schedule");
  const [rateEdit, setRateEdit] = useState<ReferenceItem | null>(null);
  const [newRate, setNewRate] = useState("");

  const refs = useQuery({
    queryKey: ["references", search, sourceFilter],
    queryFn: () => apiGet<ReferenceItem[]>(`/references?search=${encodeURIComponent(search)}${sourceFilter !== "all" ? `&source=${encodeURIComponent(sourceFilter)}` : ""}`),
  });
  const sources = useQuery({ queryKey: ["reference-sources"], queryFn: () => apiGet<string[]>("/references/sources") });

  const importRefs = useMutation({
    mutationFn: () => {
      if (!importFile) throw new Error("Choose an .xlsx or .csv file");
      return apiUpload<{ imported: number; skipped: number; warnings?: string[] }>(`/references/import?source=${encodeURIComponent(importSource)}`, (() => { const fd = new FormData(); fd.append("file", importFile); return fd; })());
    },
    onSuccess: (r) => {
      toast.success(`Imported ${r.imported} items (skipped ${r.skipped})${r.warnings?.length ? ` · ${r.warnings.length} warnings — see Import history` : ""}`);
      setImportOpen(false);
      setImportFile(null);
      qc.invalidateQueries({ queryKey: ["references"] });
      qc.invalidateQueries({ queryKey: ["reference-sources"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveRate = useMutation({
    mutationFn: () => apiPatch(`/references/${rateEdit?.id}`, { base_rate: Number(newRate) || 0 }),
    onSuccess: () => {
      toast.success("Rate updated — version bumped, history preserved");
      setRateEdit(null);
      qc.invalidateQueries({ queryKey: ["references"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="SOR / DSR / SSR Reference Library"
        subtitle="Version-controlled master rates with effective dates — the matching target for every uploaded document"
        actions={can("reference:write") && (
          <>
            <a href="/api/references/template.xlsx" data-testid="sor-template-download"><Button variant="outline"><Download className="mr-1.5 h-4 w-4" /> Upload format</Button></a>
            <Dialog open={importOpen} onOpenChange={setImportOpen}>
              <DialogTrigger render={<Button variant="outline" data-testid="reference-import-button" />}>
                <Upload className="mr-1.5 h-4 w-4" /> Import schedule
              </DialogTrigger>
              <DialogContent className="sm:max-w-md" data-testid="reference-import-dialog">
                <DialogHeader><DialogTitle>Import SOR/DSR schedule</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label>Spreadsheet (.xlsx / .csv) — use the "Upload format" template (Item Code, Parent Code, Description, Unit, Rate…)</Label>
                    <Input type="file" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} data-testid="reference-import-file" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Schedule name</Label>
                    <Input value={importSource} onChange={(e) => setImportSource(e.target.value)} data-testid="reference-import-source" />
                  </div>
                  <Button className="w-full" disabled={!importFile || importRefs.isPending} onClick={() => importRefs.mutate()} data-testid="reference-import-submit">
                    {importRefs.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />} Import
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
            <Dialog open={addOpen} onOpenChange={setAddOpen}>
              <DialogTrigger render={<Button data-testid="reference-add-button" />}>
                <Plus className="mr-1.5 h-4 w-4" /> Add item
              </DialogTrigger>
              <DialogContent className="sm:max-w-md" data-testid="reference-add-dialog">
                <DialogHeader><DialogTitle>Add reference item</DialogTitle></DialogHeader>
                <ReferenceForm onSaved={() => setAddOpen(false)} />
              </DialogContent>
            </Dialog>
          </>
        )}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-72" placeholder="Search descriptions, item codes…" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="reference-search-input" />
        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="w-52" data-testid="reference-source-filter"><SelectValue>{sourceFilter === "all" ? "All schedules" : sourceFilter}</SelectValue></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All schedules</SelectItem>
            {(sources.data ?? []).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">{refs.data?.length ?? 0} items</span>
      </div>

      {refs.isLoading ? <LoadingRows rows={8} /> : refs.data?.length ? (
        <div className="rounded-lg border bg-white" data-testid="reference-table">
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>Code</TableHead><TableHead>Description</TableHead><TableHead>Unit</TableHead>
                <TableHead className="text-right">Base rate</TableHead><TableHead>Schedule</TableHead>
                <TableHead>Department / Chapter</TableHead>
                <TableHead>Effective</TableHead><TableHead>Version</TableHead>{can("reference:write") && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {refs.data.map((r) => (
                <TableRow key={r.id} data-testid={`reference-row-${r.item_code}`}>
                  <TableCell className="font-mono text-xs font-semibold">{r.item_code}</TableCell>
                  <TableCell className="max-w-96 text-xs">{r.description}</TableCell>
                  <TableCell className="text-xs">{r.unit}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{inr(r.base_rate)}</TableCell>
                  <TableCell className="text-xs">{r.source}{r.authority ? <span className="block text-[10px] text-muted-foreground">{r.authority} · {r.year}</span> : null}</TableCell>
                  <TableCell className="text-xs">{r.department || "All"}<span className="block text-[10px] text-muted-foreground">{r.chapter}</span></TableCell>
                  <TableCell className="text-xs">{r.effective_from}</TableCell>
                  <TableCell className="font-mono text-xs">v{r.version}</TableCell>
                  {can("reference:write") && (
                    <TableCell className="text-right">
                      <Button size="xs" variant="outline" data-testid={`reference-rate-edit-${r.item_code}`} onClick={() => { setRateEdit(r); setNewRate(String(r.base_rate)); }}>Rate</Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty label="No reference items" hint="Import your departmental SOR/DSR spreadsheet — every uploaded document matches against this library." />
      )}

      <Dialog open={rateEdit !== null} onOpenChange={(o) => !o && setRateEdit(null)}>
        <DialogContent className="sm:max-w-md" data-testid="reference-rate-dialog">
          <DialogHeader><DialogTitle>Update rate — {rateEdit?.item_code}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="rounded-md bg-[#F8FAFC] p-2 text-xs text-muted-foreground">{rateEdit?.description}</p>
            <div className="space-y-1.5"><Label>New base rate (₹)</Label><Input type="number" value={newRate} onChange={(e) => setNewRate(e.target.value)} data-testid="reference-new-rate-input" /></div>
            <p className="text-xs text-muted-foreground">Previous versions stay in the rate history with the effective date and who changed it.</p>
            <Button className="w-full" onClick={() => saveRate.mutate()} data-testid="reference-rate-save">Save new version</Button>
          </div>
        </DialogContent>
      </Dialog>
      <SorTools items={refs.data ?? []} sources={sources.data ?? []} />
    </div>
  );
}

function ReferenceForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState({ item_code: "", description: "", unit: "", base_rate: "", source: "DSR 2025", category: "General", department: "", chapter: "", year: "", authority: "" });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5"><Label>SOR name</Label><Input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} data-testid="reference-source-input" /></div>
        <div className="space-y-1.5"><Label>Department</Label><Input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} data-testid="reference-department-input" placeholder="Building / Road …" /></div>
        <div className="space-y-1.5"><Label>Authority</Label><Input value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} data-testid="reference-authority-input" /></div>
        <div className="space-y-1.5"><Label>Year</Label><Input value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} data-testid="reference-year-input" /></div>
        <div className="space-y-1.5 sm:col-span-2"><Label>Chapter</Label><Input value={form.chapter} onChange={(e) => setForm({ ...form, chapter: e.target.value })} data-testid="reference-chapter-input" /></div>
        <div className="space-y-1.5"><Label>Item code</Label><Input value={form.item_code} onChange={(e) => setForm({ ...form, item_code: e.target.value })} data-testid="reference-code-input" /></div>
        <div className="space-y-1.5"><Label>Unit</Label><Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} data-testid="reference-unit-input" /></div>
        <div className="space-y-1.5 sm:col-span-2"><Label>Description</Label><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} data-testid="reference-description-input" /></div>
        <div className="space-y-1.5"><Label>Base rate (₹)</Label><Input type="number" value={form.base_rate} onChange={(e) => setForm({ ...form, base_rate: e.target.value })} data-testid="reference-rate-input" /></div>
        <div className="space-y-1.5"><Label>Category</Label><Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} data-testid="reference-category-input" /></div>
      </div>
      <Button className="w-full" data-testid="reference-save" onClick={async () => {
        try {
          const { apiPost: post } = await import("@/lib/api");
          await post("/references", { ...form, base_rate: Number(form.base_rate) || 0 });
          onSaved();
        } catch (e) { toast.error((e as Error).message); }
      }}>Save item</Button>
    </div>
  );
}
