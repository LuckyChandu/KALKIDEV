import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, FileSpreadsheet, Loader2, Sparkles, Upload } from "lucide-react";
import { apiGet, apiPost, apiUpload } from "@/lib/api";
import { useHasPermission } from "@/lib/session";
import { fmtDate, titleize } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, LoadingRows, StatusBadge } from "@/components/erp";
import { Checkbox } from "@/components/ui/checkbox";
import { Pick } from "@/components/Pick";
import SorEditDialog, { splitCode, type SorEditValues } from "@/components/SorEditDialog";
import type { DocumentBundle, DocumentRec, ProjectRow, ReferenceItem } from "@/lib/types";

const UPLOAD_TYPES = [
  ["tender", "Tender / BOQ"],
  ["sor", "SOR / DSR Schedule"],
  ["drawing", "Drawing"],
  ["specification", "Specification"],
  ["invoice", "Invoice"],
  ["other", "Other"],
];

function scoreBadge(score: number, kind: string) {
  const tone = kind === "exact" ? "default" : kind === "partial" ? "secondary" : "destructive";
  return (
    <Badge variant={tone} className="font-mono" data-testid={`match-score-${kind}`}>
      {(score * 100).toFixed(0)}% · {titleize(kind)}
    </Badge>
  );
}

export default function DocCenter({ projectId }: { projectId?: string }) {
  const qc = useQueryClient();
  const can = useHasPermission();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState("tender");
  const [uploadProject, setUploadProject] = useState(projectId ?? "");
  const [remapSearch, setRemapSearch] = useState("");
  const [remapFor, setRemapFor] = useState<string | null>(null);

  const docs = useQuery({
    queryKey: ["documents", projectId ?? "all"],
    queryFn: () => apiGet<DocumentRec[]>(`/documents${projectId ? `?project_id=${projectId}` : ""}`),
  });
  const bundle = useQuery({
    queryKey: ["document", selectedId],
    queryFn: () => apiGet<DocumentBundle>(`/documents/${selectedId}`),
    enabled: !!selectedId,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiGet<ProjectRow[]>("/projects"),
    enabled: !projectId,
  });
  const refs = useQuery({
    queryKey: ["references", remapSearch],
    queryFn: () => apiGet<ReferenceItem[]>(`/references?search=${encodeURIComponent(remapSearch)}`),
    enabled: !!remapFor,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["document", selectedId] });
    qc.invalidateQueries({ queryKey: ["approvals"] });
  };

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      if (!file) throw new Error("Choose a file first");
      fd.append("file", file);
      return apiUpload<DocumentRec>(`/documents?project_id=${uploadProject}&title=${encodeURIComponent(title)}&doc_type=${docType}`, fd);
    },
    onSuccess: (doc) => {
      toast.success(`Uploaded ${doc.filename} — run AI extraction next`);
      setUploadOpen(false);
      setFile(null);
      setTitle("");
      invalidate();
      setSelectedId(doc.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const sample = useMutation({
    mutationFn: () => apiPost<DocumentRec>(`/documents/sample?project_id=${projectId ?? ""}`),
    onSuccess: (doc) => {
      toast.success("Sample tender loaded — run AI extraction");
      invalidate();
      setSelectedId(doc.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const extract = useMutation({
    mutationFn: (id: string) => apiPost<DocumentBundle>(`/documents/${id}/extract`),
    onSuccess: (b) => {
      toast.success(`Extracted ${b.items.length} items — ${b.matches.filter((m) => m.kind !== "unmatched").length} reference matches suggested`);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const approve = useMutation({
    mutationFn: ({ id, refId }: { id: string; refId?: string }) =>
      apiPost<DocumentBundle>(`/matches/${id}/approve${refId ? `?reference_item_id=${refId}` : ""}`),
    onSuccess: () => {
      toast.success("Match approved — the reference is now traceable to the source document");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [matchFilter, setMatchFilter] = useState("all");
  const [sorEdit, setSorEdit] = useState<{ matchId: string; values: SorEditValues } | null>(null);
  const [remapSource, setRemapSource] = useState("");
  const srcList = useQuery({ queryKey: ["reference-sources"], queryFn: () => apiGet<string[]>("/references/sources") });
  const delDocs = useMutation({
    mutationFn: () => apiPost<{ deleted: number }>("/documents/bulk-delete", { ids: [...sel] }),
    onSuccess: (r) => { toast.success(`${r.deleted} documents deleted`); setSel(new Set()); setSelectedId(null); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remapNew = useMutation({
    mutationFn: ({ matchId, v }: { matchId: string; v: SorEditValues }) => apiPost<DocumentBundle>(`/matches/${matchId}/remap-new`, {
      item_code: `${v.item_no.trim()}${v.sub_item.trim()}`, description: v.description, unit: v.unit, base_rate: Number(v.rate) || 0,
      source: remapSource || srcList.data?.[0] || "", chapter: v.chapter, parent_code: v.parent_code, is_heading: v.hierarchy_level === "chapter",
      category: v.chapter || "General", department: "", year: "", authority: "" }),
    onSuccess: () => { toast.success("SOR item saved & linked to the document item"); setSorEdit(null); setRemapFor(null); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const reject = useMutation({
    mutationFn: (id: string) => apiPost<DocumentBundle>(`/matches/${id}/reject?reason=${encodeURIComponent("Rejected during verification")}`),
    onSuccess: () => {
      toast("Match rejected", { description: "The item stays unverified on the document" });
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const isImage = bundle.data ? ["jpg", "jpeg", "png", "webp"].includes(bundle.data.document.ext) : false;
  const isPdf = bundle.data?.document.ext === "pdf";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
          <DialogTrigger render={<Button data-testid="doc-upload-button" />}>
            <Upload className="mr-1.5 h-4 w-4" /> Upload document
          </DialogTrigger>
          <DialogContent className="sm:max-w-lg" data-testid="doc-upload-dialog">
            <DialogHeader>
              <DialogTitle>Upload construction document</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="doc-file">File — PDF, XLSX, CSV, DOCX, JPG, PNG (max 15 MB)</Label>
                <Input id="doc-file" type="file" data-testid="doc-upload-input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="doc-title">Title</Label>
                <Input id="doc-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Tender BOQ — School Block" data-testid="doc-upload-title" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Type</Label>
                  <Select value={docType} onValueChange={setDocType}>
                    <SelectTrigger data-testid="doc-upload-type"><SelectValue>{UPLOAD_TYPES.find((t) => t[0] === docType)?.[1]}</SelectValue></SelectTrigger>
                    <SelectContent>
                      {UPLOAD_TYPES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {!projectId && (
                  <div className="space-y-1.5">
                    <Label>Project (optional)</Label>
                    <Select value={uploadProject || "none"} onValueChange={(v) => setUploadProject(v === "none" ? "" : v)}>
                      <SelectTrigger data-testid="doc-upload-project"><SelectValue>{uploadProject ? projects.data?.find((p) => p.project.id === uploadProject)?.project.name : "No project"}</SelectValue></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No project</SelectItem>
                        {projects.data?.map((p) => <SelectItem key={p.project.id} value={p.project.id}>{p.project.code} — {p.project.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <Button className="w-full" disabled={!file || upload.isPending} onClick={() => upload.mutate()} data-testid="doc-upload-submit">
                {upload.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />} Upload
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        {can("document:write") && (
          <Button variant="outline" onClick={() => sample.mutate()} disabled={sample.isPending} data-testid="doc-sample-button">
            <Sparkles className="mr-1.5 h-4 w-4" /> Load sample tender
          </Button>
        )}
      </div>

      {docs.isLoading ? <LoadingRows /> : docs.data && docs.data.length ? (
        <div className="rounded-lg border bg-white" data-testid="documents-table">
          <Table>
            {can("document:write") ? (
              <caption className="caption-top px-3 py-2 text-left">
                <Button size="sm" variant="destructive" disabled={!sel.size || delDocs.isPending} data-testid="doc-delete-selected"
                  onClick={() => { if (window.confirm(`Delete ${sel.size} document(s)?`)) delDocs.mutate(); }}>Delete selected ({sel.size})</Button>
              </caption>
            ) : null}
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead className="w-8"><Checkbox checked={!!docs.data?.length && docs.data.every((d) => sel.has(d.id))} data-testid="doc-select-all"
                  onCheckedChange={(c) => setSel(c ? new Set(docs.data?.map((d) => d.id)) : new Set())} /></TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead className="text-right">Verified</TableHead>
                <TableHead>Extractor</TableHead>
                <TableHead>Uploaded</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.data.map((d) => (
                <TableRow key={d.id} className="cursor-pointer" data-testid={`doc-row-${d.id}`} onClick={() => setSelectedId(d.id)}>
                  <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={sel.has(d.id)} data-testid={`doc-check-${d.id}`}
                    onCheckedChange={(c) => setSel((p) => { const n = new Set(p); if (c) n.add(d.id); else n.delete(d.id); return n; })} /></TableCell>
                  <TableCell>
                    <p className="font-medium">{d.title}</p>
                    <p className="text-xs text-muted-foreground">{d.filename} · {d.project_name || "Unlinked"}</p>
                  </TableCell>
                  <TableCell><StatusBadge status={d.status} /></TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{d.items_count}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{d.verified_count}/{d.items_count}</TableCell>
                  <TableCell className="text-xs">{d.extractor || "—"}</TableCell>
                  <TableCell className="text-xs">{fmtDate(d.created_at)}</TableCell>
                  <TableCell className="text-right">
                    {d.status === "uploaded" && can("document:write") ? (
                      <Button size="sm" variant="outline" data-testid={`doc-extract-${d.id}`}
                        onClick={(e) => { e.stopPropagation(); extract.mutate(d.id); }}>
                        <Sparkles className="mr-1 h-3.5 w-3.5" /> Extract
                      </Button>
                    ) : d.status === "extracted" ? (
                      <Button size="sm" variant="ghost" data-testid={`doc-review-${d.id}`}
                        onClick={(e) => { e.stopPropagation(); setSelectedId(d.id); }}>
                        Review
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty label="No documents yet" hint="Upload a tender BOQ, SOR schedule or scanned measurement sheet — the AI extractor pulls items and matches them against the reference library." />
      )}

      {selectedId && bundle.data && (
        <Card data-testid="doc-verify-panel">
          <CardContent className="pt-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-heading font-bold">{bundle.data.document.title}</h3>
                <p className="text-xs text-muted-foreground">
                  {bundle.data.document.filename} · extractor {bundle.data.document.extractor || "—"} · {bundle.data.document.verified_count}/{bundle.data.document.items_count} verified
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => { setSelectedId(null); setRemapFor(null); }} data-testid="doc-verify-close">Close</Button>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Source document — extracted items</p>
                {bundle.data.document.has_file && isPdf && (
                  <iframe title="document preview" src={`/api/documents/${bundle.data.document.id}/file`} className="h-64 w-full rounded-md border" data-testid="doc-preview-frame" />
                )}
                {bundle.data.document.has_file && isImage && (
                  <img src={`/api/documents/${bundle.data.document.id}/file`} alt="document preview" className="h-64 w-full rounded-md border object-contain" data-testid="doc-preview-image" />
                )}
                <div className="max-h-[420px] overflow-auto rounded-md border" data-testid="doc-items-table">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-[#F1F5F9]">
                        <TableHead>#</TableHead>
                        <TableHead>Item code</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Unit</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead className="text-right">Rate</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {bundle.data.items.map((it) => (
                        <TableRow key={it.id} className={it.match?.status === "approved" ? "bg-emerald-50/50" : ""}>
                          <TableCell className="font-mono">{it.serial_no}</TableCell>
                          <TableCell className="font-mono text-xs">{it.item_code || "—"}</TableCell>
                          <TableCell className="text-xs">{it.description}</TableCell>
                          <TableCell className="text-xs">{it.unit || "—"}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">{it.quantity ?? "—"}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">{it.rate ?? "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Reference matches — verify each suggestion</p>
                  <Pick value={matchFilter} onChange={setMatchFilter} testid="match-filter" className="w-40" options={[
                    { value: "all", label: "All" }, { value: "pending", label: "Pending" }, { value: "approved", label: "Linked / approved" }, { value: "rejected", label: "Rejected list" }]} />
                </div>
                <div className="max-h-[620px] space-y-2 overflow-auto pr-1" data-testid="doc-matches-list">
                  {bundle.data.items.map((it) => {
                    const m = it.match;
                    if (!m || (matchFilter !== "all" && m.status !== matchFilter)) return null;
                    return (
                      <div key={m.id} className="rounded-md border p-3" data-testid={`match-row-${m.id}`}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs text-muted-foreground">Doc: {it.item_code ? `[${it.item_code}] ` : ""}{it.description}</p>
                            {m.reference_code ? (
                              <p className="mt-1 text-[13px] font-medium">
                                <FileSpreadsheet className="mr-1 inline h-3.5 w-3.5 text-[#0284C7]" />
                                [{m.reference_code}] {m.reference_description}
                              </p>
                            ) : (
                              <p className="mt-1 text-[13px] font-medium text-red-700">No reference match found — map manually</p>
                            )}
                            <p className="text-xs text-muted-foreground">Unit {m.reference_unit || "—"} · DSR rate {m.reference_rate ?? "—"}</p>
                          </div>
                          <div className="flex flex-col items-end gap-1.5">
                            {scoreBadge(m.score, m.kind)}
                            {m.status === "pending" && can("document:verify") && (
                              <div className="flex gap-1.5">
                                <Button size="xs" data-testid={`match-approve-${m.id}`} disabled={!m.reference_item_id && !remapFor}
                                  onClick={() => approve.mutate({ id: m.id, refId: remapFor === m.id ? undefined : m.reference_item_id })}>
                                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Approve
                                </Button>
                                <Button size="xs" variant="outline" data-testid={`match-reject-${m.id}`} onClick={() => reject.mutate(m.id)}>Reject</Button>
                                <Button size="xs" variant="ghost" data-testid={`match-remap-${m.id}`} onClick={() => { setRemapFor(remapFor === m.id ? null : m.id); setRemapSearch(""); }}>Remap</Button>
                              </div>
                            )}
                            {m.status === "approved" && <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-800">Verified by {m.verified_by_name}</Badge>}
                            {m.status === "rejected" && <Badge variant="outline" className="border-red-200 bg-red-50 text-red-700">Rejected</Badge>}
                          </div>
                        </div>
                        {remapFor === m.id && (
                          <div className="mt-2 space-y-1.5 rounded-md border bg-[#F8FAFC] p-2">
                            <div className="flex flex-wrap items-end gap-2">
                              <Pick label="Save into SOR" value={remapSource || srcList.data?.[0] || ""} onChange={setRemapSource} testid={`remap-source-${m.id}`} className="w-56 space-y-1"
                                options={(srcList.data ?? []).map((x) => ({ value: x, label: x }))} />
                              <Button size="xs" data-testid={`remap-edit-form-${m.id}`} onClick={() => { const [no, sub] = splitCode(it.item_code || ""); setSorEdit({ matchId: m.id, values: {
                                chapter: "", item_no: no, sub_item: sub, description: it.description, unit: it.unit || "", rate: it.rate ? String(it.rate) : "",
                                parent_code: "", hierarchy_level: "main", validation_status: "verified" } }); }}>Open Edit SOR form</Button>
                              <span className="text-[11px] text-muted-foreground">or pick an existing item below</span>
                            </div>
                            <Input placeholder="Search SOR / DSR descriptions…" value={remapSearch} onChange={(e) => setRemapSearch(e.target.value)} data-testid={`remap-search-${m.id}`} />
                            <div className="max-h-40 space-y-1 overflow-auto">
                              {refs.data?.map((r) => (
                                <button key={r.id} className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-[#E0F2FE]"
                                  data-testid={`remap-option-${r.id}`}
                                  onClick={() => { approve.mutate({ id: m.id, refId: r.id }); setRemapFor(null); }}>
                                  <span className="font-mono">[{r.item_code}]</span> {r.description} · {r.unit} · ₹{r.base_rate}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
      <SorEditDialog open={!!sorEdit} initial={sorEdit?.values ?? null} onClose={() => setSorEdit(null)} saving={remapNew.isPending}
        onSave={(v) => sorEdit && remapNew.mutate({ matchId: sorEdit.matchId, v })} />
    </div>
  );
}
