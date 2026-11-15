import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Download, Upload } from "lucide-react";
import { apiGet, apiUpload } from "@/lib/api";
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
                  {list.map((i) => (
                    <li key={i.id} className="flex gap-3 py-0.5 text-xs">
                      <span className="w-16 shrink-0 font-mono font-semibold">{i.item_code}</span>
                      <span className="flex-1">{i.description}</span>
                      <span className="w-14 shrink-0 text-muted-foreground">{i.unit}</span>
                      <span className="w-24 shrink-0 text-right font-mono">{inr(i.base_rate)}</span>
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
      <Tabs defaultValue="tree">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="tree" data-testid="sor-tab-tree">Chapter tree</TabsTrigger>
          <TabsTrigger value="validation" data-testid="sor-tab-validation">Validation audit</TabsTrigger>
          <TabsTrigger value="compare" data-testid="sor-tab-compare">Compare editions</TabsTrigger>
          <TabsTrigger value="history" data-testid="sor-tab-history">Import history & backup</TabsTrigger>
        </TabsList>
        <TabsContent value="tree"><Tree items={items} /></TabsContent>
        <TabsContent value="validation"><Validation /></TabsContent>
        <TabsContent value="compare"><Compare sources={sources} /></TabsContent>
        <TabsContent value="history"><History /></TabsContent>
      </Tabs>
    </div>
  );
}
