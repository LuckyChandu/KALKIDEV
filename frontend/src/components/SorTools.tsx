import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Download, Upload } from "lucide-react";
import { apiGet, apiPatch, apiPost, apiUpload } from "@/lib/api";
import { Checkbox } from "@/components/ui/checkbox";
import { fmtDate, inr } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ReferenceItem, SorCompare, SorImport, SorValidation } from "@/lib/types";

const SEV: Record<string, string> = {
  critical: "bg-red-600 text-white", high: "bg-red-50 text-red-700", medium: "bg-amber-50 text-amber-800", low: "bg-slate-100 text-slate-600",
};

function Tree({ items }: { items: ReferenceItem[] }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => {
    const g: Record<string, Record<string, ReferenceItem[]>> = {};
    for (const i of items) ((g[i.source] ??= {})[i.chapter || "Unassigned chapter"] ??= []).push(i);
    return g;
  }, [items]);
  const all = (v: boolean) => setOpen(Object.fromEntries(Object.entries(groups).flatMap(([s, ch]) => [[s, v], ...Object.keys(ch).map((c) => [`${s}|${c}`, v])])));
  return (
    <div className="space-y-2" data-testid="sor-tree">
      <div className="flex gap-2">
        <Button size="xs" variant="outline" onClick={() => all(true)} data-testid="sor-tree-expand">Expand all</Button>
        <Button size="xs" variant="outline" onClick={() => all(false)} data-testid="sor-tree-collapse">Collapse all</Button>
      </div>
      {Object.entries(groups).map(([src, chapters]) => (
        <div key={src} className="rounded-md border bg-white">
          <button type="button" className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm font-bold" onClick={() => setOpen({ ...open, [src]: !open[src] })} data-testid={`sor-tree-src-${src}`}>
            {open[src] ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}{src}
            <span className="text-xs font-normal text-muted-foreground">· {Object.values(chapters).flat().length} items</span>
          </button>
          {open[src] ? Object.entries(chapters).map(([ch, list]) => (
            <div key={ch} className="border-t pl-6">
              <button type="button" className="flex w-full items-center gap-1.5 py-1.5 text-left text-xs font-semibold" onClick={() => setOpen({ ...open, [`${src}|${ch}`]: !open[`${src}|${ch}`] })}>
                {open[`${src}|${ch}`] ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{ch}
                <span className="font-normal text-muted-foreground">({list.length})</span>
              </button>
              {open[`${src}|${ch}`] ? (
                <ul className="pb-2 pl-5">
                  {[...list].sort((a, b) => a.item_code.localeCompare(b.item_code, undefined, { numeric: true })).map((i) => (
                    <li key={i.id} className={`flex gap-3 py-0.5 text-xs ${i.is_heading ? "font-semibold" : ""}`} style={{ paddingLeft: `${((i.level || 1) - 1) * 18}px` }}>
                      <span className="w-20 shrink-0 font-mono font-semibold">{i.item_code}</span>
                      <span className="flex-1">{i.description}</span>
                      <span className="w-14 shrink-0 text-muted-foreground">{i.is_heading ? "" : i.unit}</span>
                      <span className={`w-24 shrink-0 text-right font-mono ${!i.is_heading && !i.base_rate ? "font-bold text-red-600" : ""}`}>{i.is_heading ? "" : inr(i.base_rate)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )) : null}
        </div>
      ))}
    </div>
  );
}

function ZeroRate() {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [src, setSrc] = useState("all");
  const zero = useQuery({ queryKey: ["sor-zero", src], queryFn: () => apiGet<ReferenceItem[]>(`/references?zero_rate=true&limit=2000${src !== "all" ? `&source=${encodeURIComponent(src)}` : ""}`) });
  const all = useQuery({ queryKey: ["references", "all-for-parent"], queryFn: () => apiGet<ReferenceItem[]>("/references?limit=5000") });
  const [edit, setEdit] = useState<Record<string, { rate: string; unit: string; parent: string }>>({});
  const save = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => apiPatch<ReferenceItem>(`/references/${id}`, body),
    onSuccess: (r) => { toast.success(`${r.item_code} updated`); for (const k of ["sor-zero", "references", "sor-validation"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = zero.data ?? [];
  const sources = Array.from(new Set(rows.map((r) => r.source)));
  const writer = can("reference:write");
  return (
    <div className="space-y-3" data-testid="sor-zero-rate">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-xs text-muted-foreground"><b className="text-red-700">{rows.length}</b> payable items have zero / missing rate. Set the rate & unit, attach the item under a parent, or mark it as a parent heading (headings need no rate).</p>
        <Pick value={src} onChange={setSrc} testid="sor-zero-source" className="w-56" options={[{ value: "all", label: "All schedules" }, ...sources.map((s) => ({ value: s, label: s }))]} />
      </div>
      {zero.isLoading ? <LoadingRows /> : (
        <div className="overflow-x-auto rounded-md border bg-white">
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Code</TableHead><TableHead className="min-w-64">Description (with parent)</TableHead><TableHead className="w-24">Unit</TableHead><TableHead className="w-28">Rate ₹</TableHead><TableHead className="min-w-52">Parent item</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => {
                const e = edit[r.id] ?? { rate: "", unit: r.unit ?? "", parent: r.parent_code ?? "" };
                const set = (p: Partial<typeof e>) => setEdit({ ...edit, [r.id]: { ...e, ...p } });
                const parents = (all.data ?? []).filter((x) => x.source === r.source && x.id !== r.id);
                return (
                  <TableRow key={r.id} data-testid={`sor-zero-row-${r.item_code}`}>
                    <TableCell className="font-mono text-xs font-semibold">{r.item_code}<span className="block text-[10px] font-normal text-muted-foreground">{r.source}</span></TableCell>
                    <TableCell className="max-w-96 whitespace-normal text-xs">{r.full_description || r.description}</TableCell>
                    <TableCell><Input className="h-8" value={e.unit} disabled={!writer} onChange={(ev) => set({ unit: ev.target.value })} data-testid={`sor-zero-unit-${r.item_code}`} /></TableCell>
                    <TableCell><Input className="h-8" type="number" placeholder="0.00" value={e.rate} disabled={!writer} onChange={(ev) => set({ rate: ev.target.value })} data-testid={`sor-zero-rate-${r.item_code}`} /></TableCell>
                    <TableCell>
                      <Pick value={e.parent} onChange={(v) => set({ parent: v })} testid={`sor-zero-parent-${r.item_code}`} className=""
                        options={[{ value: "", label: "— Top level (no parent)" }, ...parents.map((x) => ({ value: x.item_code, label: `${x.item_code} · ${x.description.slice(0, 50)}${x.is_heading ? " (heading)" : ""}` }))]} />
                    </TableCell>
                    <TableCell className="space-x-1 whitespace-nowrap text-right">
                      {writer ? <>
                        <Button size="xs" disabled={save.isPending} data-testid={`sor-zero-save-${r.item_code}`}
                          onClick={() => {
                            const body: Record<string, unknown> = { parent_code: e.parent, unit: e.unit };
                            if (Number(e.rate) > 0) body.base_rate = Number(e.rate);
                            else if (e.parent === (r.parent_code ?? "") && e.unit === (r.unit ?? "")) { toast.error("Enter a rate greater than 0, or change the parent"); return; }
                            save.mutate({ id: r.id, body });
                          }}>Save</Button>
                        <Button size="xs" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ id: r.id, body: { is_heading: true, unit: "", parent_code: e.parent } })} data-testid={`sor-zero-heading-${r.item_code}`}>Make parent heading</Button>
                      </> : null}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!rows.length ? <TableRow><TableCell colSpan={6} className="py-6 text-center text-sm text-emerald-700">All payable items have a rate.</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function ChapterItems({ items, sources }: { items: ReferenceItem[]; sources: string[] }) {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [src, setSrc] = useState(sources[0] ?? "");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const active = items.filter((i) => i.active !== false && i.source === (src || sources[0]));
  const chapters = useMemo(() => {
    const g: Record<string, ReferenceItem[]> = {};
    for (const i of active) (g[i.chapter || "Unassigned chapter"] ??= []).push(i);
    for (const k in g) g[k].sort((a, b) => a.item_code.localeCompare(b.item_code, undefined, { numeric: true }));
    return g;
  }, [active]);
  const toggle = (ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const del = useMutation({
    mutationFn: () => apiPost<{ deleted: number }>("/references/bulk-delete", { ids: [...sel] }),
    onSuccess: (r) => { toast.success(`${r.deleted} items deleted`); setSel(new Set()); for (const k of ["references", "sor-zero", "sor-validation", "reference-sources"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const writer = can("reference:write");
  const allIds = active.map((i) => i.id);
  return (
    <div className="space-y-3" data-testid="sor-chapter-items">
      <div className="flex flex-wrap items-end gap-3">
        <Pick label="Schedule" value={src || sources[0] || ""} onChange={(v) => { setSrc(v); setSel(new Set()); }} testid="sor-items-source" className="w-64 space-y-1.5" options={sources.map((s) => ({ value: s, label: s }))} />
        {writer ? <>
          <label className="flex items-center gap-2 pb-2 text-xs"><Checkbox checked={allIds.length > 0 && allIds.every((id) => sel.has(id))} onCheckedChange={(c) => toggle(allIds, !!c)} data-testid="sor-items-select-all" /> Select all ({allIds.length})</label>
          <Button size="sm" variant="destructive" disabled={!sel.size || del.isPending} data-testid="sor-items-delete"
            onClick={() => { if (window.confirm(`Delete ${sel.size} selected SOR item(s)?`)) del.mutate(); }}>Delete selected ({sel.size})</Button>
        </> : null}
      </div>
      {Object.entries(chapters).map(([ch, list]) => {
        const ids = list.map((i) => i.id);
        return (
          <div key={ch} className="overflow-x-auto rounded-md border bg-white" data-testid={`sor-chapter-${ch}`}>
            <div className="flex items-center gap-2 border-b bg-[#F1F5F9] px-3 py-2 text-xs font-bold">
              {writer ? <Checkbox checked={ids.every((id) => sel.has(id))} onCheckedChange={(c) => toggle(ids, !!c)} data-testid={`sor-chapter-select-${ch}`} /> : null}
              {ch} <span className="font-normal text-muted-foreground">({list.length})</span>
            </div>
            <Table>
              <TableHeader><TableRow>{writer ? <TableHead className="w-8" /> : null}<TableHead className="w-24">Item Code</TableHead><TableHead className="w-24">Parent Code</TableHead><TableHead>Description</TableHead><TableHead className="w-20">Unit</TableHead><TableHead className="w-28 text-right">Rate</TableHead></TableRow></TableHeader>
              <TableBody>
                {list.map((i) => (
                  <TableRow key={i.id} data-testid={`sor-item-row-${i.item_code}`} className={sel.has(i.id) ? "bg-red-50/50" : undefined}>
                    {writer ? <TableCell><Checkbox checked={sel.has(i.id)} onCheckedChange={(c) => toggle([i.id], !!c)} data-testid={`sor-item-check-${i.item_code}`} /></TableCell> : null}
                    <TableCell className="font-mono text-xs font-semibold">{i.item_code}</TableCell>
                    <TableCell className="font-mono text-xs">{i.parent_code || "—"}</TableCell>
                    <TableCell className={`whitespace-normal text-xs ${i.is_heading ? "font-semibold" : ""}`} style={{ paddingLeft: `${((i.level || 1) - 1) * 14 + 8}px` }}>{i.description}</TableCell>
                    <TableCell className="text-xs">{i.is_heading ? "" : i.unit}</TableCell>
                    <TableCell className={`text-right font-mono text-xs ${!i.is_heading && !i.base_rate ? "font-bold text-red-600" : ""}`}>{i.is_heading ? "" : inr(i.base_rate)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        );
      })}
      {!active.length ? <p className="text-sm text-muted-foreground">No items in this schedule.</p> : null}
    </div>
  );
}

function Validation() {
  const v = useQuery({ queryKey: ["sor-validation"], queryFn: () => apiGet<SorValidation>("/references/validation") });
  if (v.isLoading || !v.data) return <LoadingRows />;
  return (
    <div className="space-y-3" data-testid="sor-validation">
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded border bg-white px-2 py-1">Checked <b>{v.data.checked}</b> items</span>
        {Object.entries(v.data.counts).map(([k, n]) => <span key={k} className={`rounded px-2 py-1 capitalize ${SEV[k]}`} data-testid={`sor-issue-count-${k}`}>{k}: <b>{n}</b></span>)}
      </div>
      <div className="overflow-x-auto rounded-md border bg-white">
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Severity</TableHead><TableHead>Schedule</TableHead><TableHead>Code</TableHead><TableHead>Issue</TableHead><TableHead>Item snippet</TableHead></TableRow></TableHeader>
          <TableBody>
            {v.data.issues.slice(0, 300).map((i, n) => (
              <TableRow key={n}>
                <TableCell><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEV[i.severity]}`}>{i.severity}</span></TableCell>
                <TableCell className="text-xs">{i.source}</TableCell>
                <TableCell className="font-mono text-xs">{i.item_code}</TableCell>
                <TableCell className="text-xs">{i.issue}</TableCell>
                <TableCell className="max-w-72 whitespace-normal text-xs text-muted-foreground">{i.snippet}</TableCell>
              </TableRow>
            ))}
            {!v.data.issues.length ? <TableRow><TableCell colSpan={5} className="py-6 text-center text-sm text-emerald-700">No integrity issues found.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function Compare({ sources }: { sources: string[] }) {
  const [base, setBase] = useState("");
  const [target, setTarget] = useState("");
  const c = useQuery({ queryKey: ["sor-compare", base, target], queryFn: () => apiGet<SorCompare>(`/references/compare?base=${encodeURIComponent(base)}&target=${encodeURIComponent(target)}`), enabled: !!base && !!target && base !== target });
  const opts = sources.map((s) => ({ value: s, label: s }));
  return (
    <div className="space-y-3" data-testid="sor-compare">
      <div className="grid max-w-xl grid-cols-2 gap-3">
        <Pick label="Base edition" value={base} onChange={setBase} options={opts} testid="sor-compare-base" />
        <Pick label="Target edition" value={target} onChange={setTarget} options={opts} testid="sor-compare-target" />
      </div>
      {c.data ? (
        <>
          <div className="flex flex-wrap gap-2 text-xs">{Object.entries(c.data.counts).map(([k, n]) => <span key={k} className="rounded border bg-white px-2 py-1 capitalize" data-testid={`sor-compare-count-${k}`}>{k}: <b>{n}</b></span>)}</div>
          <div className="overflow-x-auto rounded-md border bg-white">
            <Table>
              <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Code</TableHead><TableHead>Description</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Base rate</TableHead><TableHead className="text-right">Target rate</TableHead><TableHead className="text-right">Diff (₹)</TableHead><TableHead className="text-right">%</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {c.data.rows.map((r) => (
                  <TableRow key={r.item_code}>
                    <TableCell className="font-mono text-xs">{r.item_code}</TableCell>
                    <TableCell className="max-w-72 whitespace-normal text-xs">{r.description}</TableCell>
                    <TableCell className="text-xs">{r.unit}{r.unit_changed ? <span className="ml-1 text-[10px] font-semibold text-red-600">unit changed</span> : null}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{r.base_rate === null ? "—" : inr(r.base_rate)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{r.target_rate === null ? "—" : inr(r.target_rate)}</TableCell>
                    <TableCell className={`text-right font-mono text-xs ${(r.diff ?? 0) > 0 ? "text-red-700" : (r.diff ?? 0) < 0 ? "text-emerald-700" : ""}`}>{r.diff === null ? "—" : inr(r.diff)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{r.pct === null ? "—" : `${r.pct}%`}</TableCell>
                    <TableCell><StatusBadge status={r.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      ) : <p className="text-xs text-muted-foreground">Choose two different schedules / editions to compare rates item by item.</p>}
    </div>
  );
}

function History() {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [file, setFile] = useState<File | null>(null);
  const h = useQuery({ queryKey: ["sor-imports"], queryFn: () => apiGet<SorImport[]>("/references/imports") });
  const restore = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append("file", file as File); return apiUpload<{ added: number; skipped: number }>("/references/restore", fd); },
    onSuccess: (r) => { toast.success(`Restored ${r.added} items (skipped ${r.skipped} existing)`); setFile(null); for (const k of ["sor-imports", "references", "reference-sources", "sor-validation"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-3" data-testid="sor-history">
      {can("config:manage") ? (
        <div className="flex flex-wrap items-end gap-3 rounded-md border bg-white p-3">
          <a href="/api/references/backup" data-testid="sor-backup-link"><Button size="sm" variant="outline"><Download className="mr-1 h-3.5 w-3.5" /> Full backup (JSON)</Button></a>
          <Input type="file" accept=".json" className="h-8 w-64" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="sor-restore-file" />
          <Button size="sm" disabled={!file || restore.isPending} onClick={() => restore.mutate()} data-testid="sor-restore-button"><Upload className="mr-1 h-3.5 w-3.5" /> Restore</Button>
          <p className="text-[11px] text-muted-foreground">Restore only adds missing items — existing rates are never overwritten or deleted.</p>
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-md border bg-white">
        <Table>
          <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>Date / time</TableHead><TableHead>File</TableHead><TableHead>Linked SOR</TableHead><TableHead className="text-right">Processed</TableHead><TableHead className="text-right">Imported</TableHead><TableHead className="text-right">Skipped</TableHead><TableHead>By</TableHead><TableHead>Notes</TableHead></TableRow></TableHeader>
          <TableBody>
            {(h.data ?? []).map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap text-xs">{fmtDate(r.ts)}</TableCell>
                <TableCell className="text-xs">{r.file_name}</TableCell>
                <TableCell className="text-xs">{r.source}</TableCell>
                <TableCell className="text-right font-mono text-xs">{r.processed}</TableCell>
                <TableCell className="text-right font-mono text-xs">{r.imported}</TableCell>
                <TableCell className="text-right font-mono text-xs">{r.skipped}</TableCell>
                <TableCell className="text-xs">{r.by}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{r.notes}</TableCell>
              </TableRow>
            ))}
            {!h.data?.length ? <TableRow><TableCell colSpan={8} className="py-6 text-center text-sm text-muted-foreground">No imports recorded yet.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function SorTools({ items, sources }: { items: ReferenceItem[]; sources: string[] }) {
  return (
    <div className="rounded-lg border bg-[#F8FAFC] p-4" data-testid="sor-tools">
      <h3 className="mb-3 font-heading text-sm font-bold">SOR master tools</h3>
      <Tabs defaultValue="zero">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="zero" data-testid="sor-tab-zero">Zero-rate verification</TabsTrigger>
          <TabsTrigger value="items" data-testid="sor-tab-items">Chapter-wise items</TabsTrigger>
          <TabsTrigger value="tree" data-testid="sor-tab-tree">Chapter tree</TabsTrigger>
          <TabsTrigger value="validation" data-testid="sor-tab-validation">Validation audit</TabsTrigger>
          <TabsTrigger value="compare" data-testid="sor-tab-compare">Compare editions</TabsTrigger>
          <TabsTrigger value="history" data-testid="sor-tab-history">Import history & backup</TabsTrigger>
        </TabsList>
        <TabsContent value="zero"><ZeroRate /></TabsContent>
        <TabsContent value="items"><ChapterItems items={items} sources={sources} /></TabsContent>
        <TabsContent value="tree"><Tree items={items.filter((i) => i.active !== false)} /></TabsContent>
        <TabsContent value="validation"><Validation /></TabsContent>
        <TabsContent value="compare"><Compare sources={sources} /></TabsContent>
        <TabsContent value="history"><History /></TabsContent>
      </Tabs>
    </div>
  );
}
