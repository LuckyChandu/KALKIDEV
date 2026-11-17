import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FileSearch, Pencil, Trash2, Upload } from "lucide-react";
import { apiGet, apiPatch, apiPost, apiUpload } from "@/lib/api";
import { inr } from "@/lib/format";
import { LoadingRows } from "@/components/erp";
import { Field, Pick } from "@/components/Pick";
import SorEditDialog, { type SorEditValues } from "@/components/SorEditDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SorFileInfo, SorMaster, SorStagingList, SorStagingRow } from "@/lib/types";
import SorMasterForm from "@/components/SorMasterForm";

const TONE: Record<string, string> = { verified: "bg-emerald-50 text-emerald-800", warning: "bg-amber-50 text-amber-800", error: "bg-red-50 text-red-700" };
const LEVEL: Record<string, string> = { main: "Main", sub: "Sub", nested: "Nested", chapter: "Chapter" };

export default function SorStaging({ sources }: { sources: string[] }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<SorFileInfo | null>(null);
  const [cfg, setCfg] = useState({ preserve_hierarchy: true, merge_multiline: true, strict_rate: true, schedule: "", department: "" });
  const [filter, setFilter] = useState("all");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<SorStagingRow | null>(null);
  const [inline, setInline] = useState<{ id: string; text: string } | null>(null);
  const [commitCfg, setCommitCfg] = useState({ version: "1.0", effective_from: "" });
  const [masterId, setMasterId] = useState("");
  const [masterOpen, setMasterOpen] = useState(false);
  const masters = useQuery({ queryKey: ["sor-masters"], queryFn: () => apiGet<SorMaster[]>("/sor-masters") });
  const master = masters.data?.find((m) => m.id === masterId);

  const list = useQuery({ queryKey: ["sor-staging", filter], queryFn: () => apiGet<SorStagingList>(`/sor-staging${filter !== "all" ? `?status=${filter}` : ""}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["sor-staging"] }); };
  const err = (e: Error) => toast.error(e.message);

  const analyze = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append("file", file as File); return apiUpload<SorFileInfo>("/sor-staging/analyze", fd); },
    onSuccess: (r) => { setInfo(r); if (!cfg.schedule) setCfg((c) => ({ ...c, schedule: r.file_name.replace(/\.[^.]+$/, "") })); }, onError: err,
  });
  const extract = useMutation({
    mutationFn: () => apiPost<{ extracted: number; counts: Record<string, number>; text_layer: boolean }>("/sor-staging/extract", { file_id: info?.id, sor_master_id: masterId, ...cfg }),
    onSuccess: (r) => { toast.success(`${r.extracted} records extracted to staging`); if (!r.text_layer) toast.warning("PDF looks scanned (no text layer) — few rows may be found"); refresh(); }, onError: err,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, string> }) => apiPatch<SorStagingRow>(`/sor-staging/${id}`, body),
    onSuccess: () => { toast.success("Row updated & re-validated"); setEditing(null); setInline(null); refresh(); }, onError: err,
  });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => apiPost<{ deleted?: number; committed?: number; skipped?: string[] }>(path, body),
    onSuccess: (r) => {
      if (r.committed !== undefined) {
        toast.success(`${r.committed} items saved to SOR library${r.skipped?.length ? ` · ${r.skipped.length} skipped` : ""}`);
        for (const k of ["references", "reference-sources", "sor-zero", "sor-validation", "sor-imports"]) qc.invalidateQueries({ queryKey: [k] });
      } else toast.success(r.deleted !== undefined ? `${r.deleted} rows removed` : "Re-validated");
      setSel(new Set()); refresh();
    }, onError: err,
  });

  const rows = list.data?.rows ?? [];
  const counts = list.data?.counts ?? {};
  const toggle = (ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const toEdit = (r: SorStagingRow): SorEditValues => ({ chapter: r.chapter, item_no: r.item_no, sub_item: r.sub_item, description: r.description, unit: r.unit,
    rate: r.rate_leftover || (r.rate ? String(r.rate) : r.rate_raw), parent_code: r.parent_code, hierarchy_level: r.hierarchy_level, validation_status: r.status });

  return (
    <div className="space-y-4" data-testid="sor-staging">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 rounded-md border bg-white p-4 lg:col-span-2">
          <p className="text-sm font-bold">1. SOR master record</p>
          <div className="flex flex-wrap items-end gap-2">
            <Pick value={masterId} onChange={(v) => { setMasterId(v); const m = masters.data?.find((x) => x.id === v); if (m) setCfg((c) => ({ ...c, schedule: m.title, department: m.category })); }}
              testid="sor-master-select" className="w-80" placeholder="Select SOR master (envelope)…"
              options={(masters.data ?? []).map((m) => ({ value: m.id, label: `${m.record_no} · ${m.title} (${m.year})` }))} />
            <Button size="sm" variant="outline" onClick={() => setMasterOpen(true)} data-testid="sor-master-new">+ Register new SOR</Button>
          </div>
          {master ? (
            <p className="rounded-md border bg-slate-50 px-3 py-2 text-[11px] text-muted-foreground" data-testid="sor-master-summary">
              <b className="text-foreground">{master.record_no}</b> · {master.authority}{master.state ? `, ${master.state}` : ""} · {master.category} · FY {master.year}
              {master.revision ? ` · Rev ${master.revision}` : ""}{master.effective_date ? ` · effective ${master.effective_date}` : ""} · {master.item_count} items in library
            </p>
          ) : null}
          <p className="pt-1 text-sm font-bold">2. Upload SOR file</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input type="file" accept=".pdf,.xlsx,.xls,.csv" className="h-9 w-72" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setInfo(null); }} data-testid="sor-staging-file" />
            <Button size="sm" variant="outline" disabled={!file || analyze.isPending} onClick={() => analyze.mutate()} data-testid="sor-staging-analyze"><Upload className="mr-1 h-3.5 w-3.5" /> Upload & analyse</Button>
          </div>
          <p className="pt-1 text-sm font-bold">3. Intelligent Parser Config</p>
          <div className="space-y-2 text-xs">
            {([
              ["preserve_hierarchy", "Preserve Hierarchy (4 → 4.1 → 4.1.1)", "Identifies sub-items with brackets e.g. 4.1.1(i), Roman numerals, and alphabetic tags."],
              ["merge_multiline", "Merge Multi-line Descriptions", "Combines wrapped text lines while preventing page headers/footers intrusion."],
              ["strict_rate", "Strict Rate Sanitization", "Strips currency symbols (₹, Rs.) & thousands commas. Preserves unparsed strings in warnings."],
            ] as const).map(([k, t, d]) => (
              <label key={k} className="flex items-start gap-2">
                <Checkbox checked={cfg[k]} onCheckedChange={(c) => setCfg({ ...cfg, [k]: !!c })} data-testid={`sor-cfg-${k}`} />
                <span><b>{t}</b><span className="block text-muted-foreground">{d}</span></span>
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Save into SOR (from master record)" value={cfg.schedule} onChange={(x) => setCfg({ ...cfg, schedule: x })} testid="sor-cfg-schedule" placeholder={sources[0] ?? "ISSR 2025 Road"} />
            <Field label="Department" value={cfg.department} onChange={(x) => setCfg({ ...cfg, department: x })} testid="sor-cfg-department" placeholder="Road" />
          </div>
          <Button disabled={!info || !cfg.schedule.trim() || extract.isPending} onClick={() => extract.mutate()} data-testid="sor-staging-extract">
            <FileSearch className="mr-1.5 h-4 w-4" /> {extract.isPending ? "Extracting…" : "Run Intelligent Extraction"}
          </Button>
        </div>
        <div className="rounded-md border bg-white p-4 text-xs" data-testid="sor-file-details">
          <p className="mb-2 text-sm font-bold">Detected Source Attributes</p>
          {info ? (
            <dl className="space-y-1.5">
              <div><dt className="text-muted-foreground">File:</dt><dd className="break-all font-medium" data-testid="sor-file-name">{info.file_name}</dd></div>
              <div><dt className="text-muted-foreground">Size:</dt><dd className="font-medium">{info.size_mb} MB</dd></div>
              <div><dt className="text-muted-foreground">Detected Format:</dt><dd className="font-medium">{info.format}</dd></div>
              <div><dt className="text-muted-foreground">Pages / Rows:</dt><dd className="font-medium" data-testid="sor-file-pages">{info.format === "PDF" ? `${info.pages} Pages` : `${info.rows} Rows`}</dd></div>
              {info.format === "PDF" && !info.text_layer ? <p className="rounded bg-amber-50 p-2 text-amber-800">No text layer found — this looks like a scanned PDF.</p> : null}
            </dl>
          ) : <p className="text-muted-foreground">Upload a file to see its details here.</p>}
        </div>
      </div>

      <div className="rounded-md border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <p className="text-sm font-bold">Verification Staging Area</p>
            <p className="text-xs text-muted-foreground"><b data-testid="sor-staging-total">{list.data?.total ?? 0}</b> Records in Staging · Carefully inspect, modify rates, edit parent links, and validate before committing to the Master Library.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pick value={filter} onChange={(v) => { setFilter(v); setSel(new Set()); }} testid="sor-staging-filter" className="w-44"
              options={[{ value: "all", label: "All Statuses" }, { value: "verified", label: `Verified Only (${counts.verified ?? 0})` }, { value: "warning", label: `Warnings Only (${counts.warning ?? 0})` }, { value: "error", label: `Errors Only (${counts.error ?? 0})` }]} />
            <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "/sor-staging/revalidate" })} data-testid="sor-staging-revalidate">Re-Validate All</Button>
            <a href="/api/sor-staging/export.csv" data-testid="sor-staging-export"><Button size="sm" variant="outline"><Download className="mr-1 h-3.5 w-3.5" /> Export Preview</Button></a>
            <Input className="h-8 w-20" value={commitCfg.version} onChange={(e) => setCommitCfg({ ...commitCfg, version: e.target.value })} title="Version" data-testid="sor-commit-version" />
            <Input type="date" className="h-8 w-36" value={commitCfg.effective_from} onChange={(e) => setCommitCfg({ ...commitCfg, effective_from: e.target.value })} title="Effective from" data-testid="sor-commit-effective" />
            <Button size="sm" disabled={act.isPending || (!sel.size && !(counts.verified ?? 0))} data-testid="sor-staging-commit"
              onClick={() => act.mutate({ path: "/sor-staging/commit", body: { ids: [...sel], ...commitCfg } })}>Approve & Commit to SOR {sel.size ? `(${sel.size} selected)` : "(all verified)"}</Button>
            <Button size="sm" variant="destructive" disabled={!sel.size} onClick={() => act.mutate({ path: "/sor-staging/delete", body: { ids: [...sel] } })} data-testid="sor-staging-delete-selected">Delete Selected</Button>
            <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => { if (window.confirm("Clear all staging rows?")) act.mutate({ path: "/sor-staging/clear" }); }} data-testid="sor-staging-clear">Clear All</Button>
          </div>
        </div>
        {list.isLoading ? <div className="p-4"><LoadingRows /></div> : (
          <div className="max-h-[70vh] overflow-auto">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-[#F1F5F9]">
                <TableRow>
                  <TableHead className="w-8"><Checkbox checked={rows.length > 0 && rows.every((r) => sel.has(r.id))} onCheckedChange={(c) => toggle(rows.map((r) => r.id), !!c)} data-testid="sor-staging-select-all" /></TableHead>
                  <TableHead>S.No</TableHead><TableHead>Chapter</TableHead><TableHead>Item No.</TableHead><TableHead>Sub-Item</TableHead>
                  <TableHead className="min-w-72">Description (Double-click to edit)</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Rate (₹)</TableHead>
                  <TableHead>Parent</TableHead><TableHead>Level</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={r.id} data-testid={`sor-staging-row-${r.item_code}`} className={sel.has(r.id) ? "bg-sky-50/60" : undefined}>
                    <TableCell><Checkbox checked={sel.has(r.id)} onCheckedChange={(c) => toggle([r.id], !!c)} data-testid={`sor-staging-check-${r.item_code}`} /></TableCell>
                    <TableCell className="text-xs">{i + 1}</TableCell>
                    <TableCell className="max-w-32 truncate text-xs" title={r.chapter}>{r.chapter || "—"}</TableCell>
                    <TableCell className="font-mono text-xs font-semibold">{r.item_no}</TableCell>
                    <TableCell className="font-mono text-xs">{r.sub_item || "—"}</TableCell>
                    <TableCell className="whitespace-normal text-xs" onDoubleClick={() => setInline({ id: r.id, text: r.description })}>
                      {inline?.id === r.id ? (
                        <textarea autoFocus className="w-full rounded border p-1 text-xs" rows={3} value={inline.text} data-testid={`sor-staging-inline-${r.item_code}`}
                          onChange={(e) => setInline({ id: r.id, text: e.target.value })}
                          onBlur={() => (inline.text !== r.description ? patch.mutate({ id: r.id, body: { description: inline.text } }) : setInline(null))}
                          onKeyDown={(e) => { if (e.key === "Escape") setInline(null); }} />
                      ) : <span className={r.is_heading ? "font-semibold" : ""}>{r.description}</span>}
                      {r.messages?.length ? <span className="mt-0.5 block text-[10px] text-muted-foreground">{r.messages.join(" · ")}</span> : null}
                    </TableCell>
                    <TableCell className="text-xs">{r.unit || "—"}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{r.rate_leftover ? <span className="text-red-600">{r.rate_leftover}</span> : r.rate ? inr(r.rate) : "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{r.parent_code || "—"}</TableCell>
                    <TableCell className="text-xs">{LEVEL[r.hierarchy_level] ?? r.hierarchy_level}</TableCell>
                    <TableCell><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${TONE[r.status]}`} data-testid={`sor-staging-status-${r.item_code}`}>{r.status}</span></TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button size="xs" variant="ghost" onClick={() => setEditing(r)} data-testid={`sor-staging-edit-${r.item_code}`}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="xs" variant="ghost" onClick={() => act.mutate({ path: "/sor-staging/delete", body: { ids: [r.id] } })} data-testid={`sor-staging-del-${r.item_code}`}><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!rows.length ? <TableRow><TableCell colSpan={12} className="py-8 text-center text-sm text-muted-foreground">Staging is empty — upload a SOR file and run extraction.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      <SorMasterForm open={masterOpen} onClose={() => setMasterOpen(false)} nextNo={`SOR-${String((masters.data?.length ?? 0) + 1).padStart(4, "0")}`}
        onSaved={(m, proceed, fileInfo) => { setMasterOpen(false); setMasterId(m.id); setCfg((c) => ({ ...c, schedule: m.title, department: m.category }));
          if (fileInfo) setInfo(fileInfo);
          else if (proceed) setTimeout(() => document.querySelector<HTMLInputElement>('[data-testid="sor-staging-file"]')?.click(), 200); }} />
      <SorEditDialog open={!!editing} initial={editing ? toEdit(editing) : null} onClose={() => setEditing(null)} saving={patch.isPending} showStatus={false}
        onSave={(v) => editing && patch.mutate({ id: editing.id, body: { chapter: v.chapter, item_no: v.item_no, sub_item: v.sub_item, description: v.description, unit: v.unit, rate: v.rate, parent_code: v.parent_code, hierarchy_level: v.hierarchy_level } })} />
    </div>
  );
}
