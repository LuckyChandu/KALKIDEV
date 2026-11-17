import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Download, Pencil, Upload } from "lucide-react";
import { apiGet, apiPatch, apiPost, apiUpload } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Pick } from "@/components/Pick";
import SorEditDialog, { splitCode, type SorEditValues } from "@/components/SorEditDialog";
import SorStaging from "@/components/SorStaging";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ReferenceItem, SorCompare, SorImport, SorValidation } from "@/lib/types";

type OnEdit = (item: ReferenceItem) => void;

const SEV: Record<string, string> = {
  critical: "bg-red-600 text-white", high: "bg-red-50 text-red-700", medium: "bg-amber-50 text-amber-800", low: "bg-slate-100 text-slate-600",
};

/** Standard SOR header used in every part: Code · Description · Unit · Base rate · Schedule · Department / Chapter · Effective · Version. */
function StdHead({ select, extra }: { select?: React.ReactNode; extra?: string[] }) {
  return (
    <TableHeader>
      <TableRow className="bg-[#F1F5F9]">
        {select !== undefined ? <TableHead className="w-8">{select}</TableHead> : null}
        <TableHead className="w-24">Code</TableHead><TableHead className="min-w-64">Description</TableHead><TableHead className="w-16">Unit</TableHead>
        <TableHead className="w-28 text-right">Base rate</TableHead><TableHead>Schedule</TableHead><TableHead>Department / Chapter</TableHead>
        <TableHead>Effective</TableHead><TableHead>Version</TableHead>
        {(extra ?? []).map((h) => <TableHead key={h}>{h}</TableHead>)}
        <TableHead className="text-right">Actions</TableHead>
      </TableRow>
    </TableHeader>
  );
}

function StdCells({ i }: { i: ReferenceItem }) {
  return (
    <>
      <TableCell className="font-mono text-xs font-semibold">{i.item_code}{i.parent_code ? <span className="block text-[10px] font-normal text-muted-foreground">↳ {i.parent_code}</span> : null}</TableCell>
      <TableCell className={`whitespace-normal text-xs ${i.is_heading ? "font-semibold" : ""}`} style={{ paddingLeft: `${((i.level || 1) - 1) * 14 + 8}px` }}>{i.description}</TableCell>
      <TableCell className="text-xs">{i.is_heading ? "" : i.unit}</TableCell>
      <TableCell className={`text-right font-mono text-xs ${!i.is_heading && !i.base_rate ? "font-bold text-red-600" : ""}`}>{i.is_heading ? "Heading" : inr(i.base_rate)}</TableCell>
      <TableCell className="text-xs">{i.source}</TableCell>
      <TableCell className="text-xs">{[i.department, i.chapter].filter(Boolean).join(" / ") || "—"}</TableCell>
      <TableCell className="whitespace-nowrap text-xs">{i.effective_from || "—"}</TableCell>
      <TableCell className="text-xs">{i.version || "—"}</TableCell>
    </>
  );
}

function EditBtn({ item, onEdit, can }: { item?: ReferenceItem; onEdit: OnEdit; can: boolean }) {
  if (!item || !can) return null;
  return <Button size="xs" variant="ghost" onClick={() => onEdit(item)} data-testid={`sor-edit-btn-${item.item_code}`}><Pencil className="h-3.5 w-3.5" /></Button>;
}

function ChapterItems({ items, sources, onEdit, writer }: { items: ReferenceItem[]; sources: string[]; onEdit: OnEdit; writer: boolean }) {
  const qc = useQueryClient();
  const [src, setSrc] = useState(sources[0] ?? "");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const cur = src || sources[0] || "";
  const active = items.filter((i) => i.source === cur);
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
  const allIds = active.map((i) => i.id);
  return (
    <div className="space-y-3" data-testid="sor-chapter-items">
      <div className="flex flex-wrap items-end gap-3">
        <Pick label="Schedule" value={cur} onChange={(v) => { setSrc(v); setSel(new Set()); }} testid="sor-items-source" className="w-64 space-y-1.5" options={sources.map((s) => ({ value: s, label: s }))} />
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
            <div className="flex items-center gap-2 border-b bg-[#E2E8F0] px-3 py-2 text-xs font-bold">
              {writer ? <Checkbox checked={ids.every((id) => sel.has(id))} onCheckedChange={(c) => toggle(ids, !!c)} data-testid={`sor-chapter-select-${ch}`} /> : null}
              {ch} <span className="font-normal text-muted-foreground">({list.length})</span>
            </div>
            <Table>
              <StdHead select={writer ? "" : undefined} />
              <TableBody>
                {list.map((i) => (
                  <TableRow key={i.id} data-testid={`sor-item-row-${i.item_code}`} className={sel.has(i.id) ? "bg-red-50/50" : undefined}>
                    {writer ? <TableCell><Checkbox checked={sel.has(i.id)} onCheckedChange={(c) => toggle([i.id], !!c)} data-testid={`sor-item-check-${i.item_code}`} /></TableCell> : null}
                    <StdCells i={i} />
                    <TableCell className="text-right"><EditBtn item={i} onEdit={onEdit} can={writer} /></TableCell>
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

function Tree({ items, onEdit, writer }: { items: ReferenceItem[]; onEdit: OnEdit; writer: boolean }) {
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
            <div key={ch} className="border-t">
              <button type="button" className="flex w-full items-center gap-1.5 px-6 py-1.5 text-left text-xs font-semibold" onClick={() => setOpen({ ...open, [`${src}|${ch}`]: !open[`${src}|${ch}`] })}>
                {open[`${src}|${ch}`] ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{ch}
                <span className="font-normal text-muted-foreground">({list.length})</span>
              </button>
              {open[`${src}|${ch}`] ? (
                <div className="overflow-x-auto">
                  <Table>
                    <StdHead />
                    <TableBody>
                      {[...list].sort((a, b) => a.item_code.localeCompare(b.item_code, undefined, { numeric: true })).map((i) => (
                        <TableRow key={i.id}><StdCells i={i} /><TableCell className="text-right"><EditBtn item={i} onEdit={onEdit} can={writer} /></TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
            </div>
          )) : null}
        </div>
      ))}
    </div>
  );
}

function ZeroRate({ items, onEdit, writer }: { items: ReferenceItem[]; onEdit: OnEdit; writer: boolean }) {
  const qc = useQueryClient();
  const [src, setSrc] = useState("all");
  const zero = items.filter((i) => !i.is_heading && !(i.base_rate > 0));
  const rows = zero.filter((r) => src === "all" || r.source === src);
  const sources = Array.from(new Set(zero.map((r) => r.source)));
  const heading = useMutation({
    mutationFn: (id: string) => apiPatch<ReferenceItem>(`/references/${id}`, { is_heading: true, unit: "" }),
    onSuccess: (r) => { toast.success(`${r.item_code} marked as parent heading`); for (const k of ["references", "sor-validation"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-3" data-testid="sor-zero-rate">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-xs text-muted-foreground"><b className="text-red-700" data-testid="sor-zero-count">{rows.length}</b> payable items have zero / missing rate. Use Edit to set rate, unit, parent or level — fixed items leave this list automatically.</p>
        <Pick value={src} onChange={setSrc} testid="sor-zero-source" className="w-56" options={[{ value: "all", label: "All schedules" }, ...sources.map((s) => ({ value: s, label: s }))]} />
      </div>
      <div className="overflow-x-auto rounded-md border bg-white">
        <Table>
          <StdHead />
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} data-testid={`sor-zero-row-${r.item_code}`}>
                <StdCells i={r} />
                <TableCell className="whitespace-nowrap text-right">
                  <EditBtn item={r} onEdit={onEdit} can={writer} />
                  {writer ? <Button size="xs" variant="outline" disabled={heading.isPending} onClick={() => heading.mutate(r.id)} data-testid={`sor-zero-heading-${r.item_code}`}>Make parent heading</Button> : null}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length ? <TableRow><TableCell colSpan={9} className="py-6 text-center text-sm text-emerald-700">All payable items have a rate.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function Validation({ byId, onEdit, writer }: { byId: Map<string, ReferenceItem>; onEdit: OnEdit; writer: boolean }) {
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
          <StdHead extra={["Severity", "Issue"]} />
          <TableBody>
            {v.data.issues.slice(0, 300).map((iss, n) => {
              const it = byId.get(iss.id);
              return (
                <TableRow key={n}>
                  {it ? <StdCells i={it} /> : <TableCell colSpan={8} className="text-xs">{iss.item_code} · {iss.snippet}</TableCell>}
                  <TableCell><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEV[iss.severity]}`}>{iss.severity}</span></TableCell>
                  <TableCell className="text-xs">{iss.issue}</TableCell>
                  <TableCell className="text-right"><EditBtn item={it} onEdit={onEdit} can={writer} /></TableCell>
                </TableRow>
              );
            })}
            {!v.data.issues.length ? <TableRow><TableCell colSpan={11} className="py-6 text-center text-sm text-emerald-700">No integrity issues found.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function Compare({ sources, byId, onEdit, writer }: { sources: string[]; byId: Map<string, ReferenceItem>; onEdit: OnEdit; writer: boolean }) {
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
              <StdHead extra={["Other edition rate", "Diff (₹)", "%", "Status"]} />
              <TableBody>
                {c.data.rows.map((r) => {
                  const it = byId.get(r.target_id) ?? byId.get(r.base_id);
                  const other = r.target_id ? r.base_rate : r.target_rate;
                  return (
                    <TableRow key={r.item_code}>
                      {it ? <StdCells i={it} /> : <TableCell colSpan={8} className="text-xs">{r.item_code} · {r.description}</TableCell>}
                      <TableCell className="text-right font-mono text-xs">{other === null ? "—" : inr(other)}{r.unit_changed ? <span className="block text-[10px] font-semibold text-red-600">unit changed</span> : null}</TableCell>
                      <TableCell className={`text-right font-mono text-xs ${(r.diff ?? 0) > 0 ? "text-red-700" : (r.diff ?? 0) < 0 ? "text-emerald-700" : ""}`}>{r.diff === null ? "—" : inr(r.diff)}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{r.pct === null ? "—" : `${r.pct}%`}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-right"><EditBtn item={it} onEdit={onEdit} can={writer} /></TableCell>
                    </TableRow>
                  );
                })}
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
                <TableCell className="max-w-96 whitespace-normal text-xs text-muted-foreground">{r.notes}</TableCell>
              </TableRow>
            ))}
            {!h.data?.length ? <TableRow><TableCell colSpan={8} className="py-6 text-center text-sm text-muted-foreground">No imports recorded yet.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function toValues(i: ReferenceItem): SorEditValues {
  const [no, sub] = splitCode(i.item_code);
  return {
    chapter: i.chapter ?? "", item_no: no, sub_item: i.sub_item || sub, description: i.description, unit: i.unit ?? "",
    rate: i.base_rate ? String(i.base_rate) : "", parent_code: i.parent_code ?? "",
    hierarchy_level: i.hierarchy_level || (i.is_heading ? "chapter" : (i.level ?? 1) >= 3 ? "nested" : (i.level ?? 1) === 2 ? "sub" : "main"),
    validation_status: i.validation_status || "verified",
  };
}

export default function SorTools({ sources }: { items?: ReferenceItem[]; sources: string[] }) {
  const qc = useQueryClient();
  const can = useHasPermission();
  const writer = can("reference:write");
  const all = useQuery({ queryKey: ["references", "all-for-tools"], queryFn: () => apiGet<ReferenceItem[]>("/references?limit=5000") });
  const items = useMemo(() => (all.data ?? []).filter((i) => i.active !== false), [all.data]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const [editing, setEditing] = useState<ReferenceItem | null>(null);
  const save = useMutation({
    mutationFn: ({ id, v }: { id: string; v: SorEditValues }) => apiPatch<ReferenceItem>(`/references/${id}`, {
      chapter: v.chapter, item_code: `${v.item_no.trim()}${v.sub_item.trim()}`, sub_item: v.sub_item.trim(), description: v.description,
      unit: v.unit, parent_code: v.parent_code.trim(), hierarchy_level: v.hierarchy_level, validation_status: v.validation_status,
      is_heading: v.hierarchy_level === "chapter" || (!v.unit.trim() && !(Number(v.rate) > 0)),
      ...(Number(v.rate) > 0 ? { base_rate: Number(v.rate) } : {}),
    }),
    onSuccess: (r) => { toast.success(`${r.item_code} saved`); setEditing(null); for (const k of ["references", "sor-validation", "sor-compare"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const onEdit: OnEdit = (i) => setEditing(i);
  return (
    <div className="rounded-lg border bg-[#F8FAFC] p-4" data-testid="sor-tools">
      <h3 className="mb-3 font-heading text-sm font-bold">SOR master tools</h3>
      <Tabs defaultValue="staging">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="staging" data-testid="sor-tab-staging">Intelligent import & staging</TabsTrigger>
          <TabsTrigger value="items" data-testid="sor-tab-items">Chapter-wise items</TabsTrigger>
          <TabsTrigger value="zero" data-testid="sor-tab-zero">Zero-rate verification</TabsTrigger>
          <TabsTrigger value="tree" data-testid="sor-tab-tree">Chapter tree</TabsTrigger>
          <TabsTrigger value="validation" data-testid="sor-tab-validation">Validation audit</TabsTrigger>
          <TabsTrigger value="compare" data-testid="sor-tab-compare">Compare editions</TabsTrigger>
          <TabsTrigger value="history" data-testid="sor-tab-history">Import history & backup</TabsTrigger>
        </TabsList>
        <TabsContent value="staging">{writer ? <SorStaging sources={sources} /> : <p className="text-sm text-muted-foreground">You need SOR edit rights to import.</p>}</TabsContent>
        {all.isLoading ? <LoadingRows /> : <>
          <TabsContent value="items"><ChapterItems items={items} sources={sources} onEdit={onEdit} writer={writer} /></TabsContent>
          <TabsContent value="zero"><ZeroRate items={items} onEdit={onEdit} writer={writer} /></TabsContent>
          <TabsContent value="tree"><Tree items={items} onEdit={onEdit} writer={writer} /></TabsContent>
          <TabsContent value="validation"><Validation byId={byId} onEdit={onEdit} writer={writer} /></TabsContent>
          <TabsContent value="compare"><Compare sources={sources} byId={byId} onEdit={onEdit} writer={writer} /></TabsContent>
        </>}
        <TabsContent value="history"><History /></TabsContent>
      </Tabs>
      <SorEditDialog open={!!editing} initial={editing ? toValues(editing) : null} onClose={() => setEditing(null)} saving={save.isPending}
        onSave={(v) => editing && save.mutate({ id: editing.id, v })} />
    </div>
  );
}
