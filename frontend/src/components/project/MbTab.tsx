import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileDown, FileSpreadsheet, Plus, Trash2 } from "lucide-react";
import { apiGet, apiPost, apiPatch } from "@/lib/api";
import { fmtDate, inr, num, titleize } from "@/lib/format";
import { Empty, Money, StatusBadge } from "@/components/erp";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BoqItem, MBEntry, MeasurementSheet, SheetContext } from "@/lib/types";

interface Row { description: string; length: string; breadth: string; depth: string; nos: string; }

export default function MbTab({ projectId, boq, can }: { projectId: string; boq: BoqItem[]; can: (p: string) => boolean }) {
  const qc = useQueryClient();
  const [boqItemId, setBoqItemId] = useState(boq[0]?.id ?? "");
  const [createOpen, setCreateOpen] = useState(false);
  const [editSheet, setEditSheet] = useState<MeasurementSheet | null>(null);
  const [rows, setRows] = useState<Row[]>([{ description: "", length: "", breadth: "", depth: "", nos: "1" }]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState("");

  const context = useQuery({
    queryKey: ["mb-context", projectId, boqItemId],
    queryFn: () => apiGet<SheetContext>(`/mb/context/${projectId}/${boqItemId}`),
    enabled: !!boqItemId,
  });
  const sheets = useQuery({
    queryKey: ["mb-sheets", projectId, boqItemId],
    queryFn: () => apiGet<MeasurementSheet[]>(`/mb/sheets?project_id=${projectId}&boq_item_id=${boqItemId}`),
    enabled: !!boqItemId,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["mb-sheets", projectId] });
    qc.invalidateQueries({ queryKey: ["mb-context", projectId] });
    qc.invalidateQueries({ queryKey: ["project", projectId] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["approvals"] });
  };

  const run = (fn: () => Promise<unknown>, msg: string) =>
    fn().then(() => { toast.success(msg); invalidate(); }).catch((e: Error) => toast.error(e.message));

  const rowQty = (r: Row) =>
    Number(r.length) || Number(r.breadth) || Number(r.depth)
      ? Number(r.length) * Number(r.breadth) * Number(r.depth) * (Number(r.nos) || 1)
      : Number(r.nos) || 0;
  const rowsTotal = rows.reduce((s, r) => s + rowQty(r), 0);

  const openCreate = () => {
    setRows([{ description: "", length: "", breadth: "", depth: "", nos: "1" }]);
    setDate(new Date().toISOString().slice(0, 10));
    setRemarks("");
    setCreateOpen(true);
  };
  const openEdit = (s: MeasurementSheet) => {
    setRows(s.entries.map((e) => ({ description: e.description, length: String(e.length), breadth: String(e.breadth), depth: String(e.depth), nos: String(e.nos) })));
    setDate(s.date);
    setRemarks(s.remarks);
    setEditSheet(s);
  };

  const payloadEntries = (): MBEntry[] =>
    rows.map((r, i) => ({
      id: "", no: i + 1, description: r.description,
      length: Number(r.length) || 0, breadth: Number(r.breadth) || 0, depth: Number(r.depth) || 0,
      nos: Number(r.nos) || 1, qty: rowQty(r),
    }));

  const createSheet = () =>
    run(async () => {
      await apiPost("/mb/sheets", { project_id: projectId, boq_item_id: boqItemId, date, remarks, entries: payloadEntries() });
      setCreateOpen(false);
    }, "Measurement sheet created");

  const saveEdit = () =>
    run(async () => {
      if (!editSheet) return;
      await apiPatch(`/mb/sheets/${editSheet.id}/entries`, { entries: payloadEntries(), date, remarks });
      setEditSheet(null);
    }, "Sheet updated");

  const current = boq.find((b) => b.id === boqItemId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-80 space-y-1.5">
          <Label>BOQ item</Label>
          <Select value={boqItemId} onValueChange={setBoqItemId}>
            <SelectTrigger data-testid="mb-boq-select"><SelectValue>{current ? `${current.serial_no}. ${current.description.slice(0, 40)}…` : "Select"}</SelectValue></SelectTrigger>
            <SelectContent>
              {boq.map((b) => <SelectItem key={b.id} value={b.id}>{b.serial_no}. [{b.item_code}] {b.description.slice(0, 60)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {context.data && (
          <div className="flex gap-4 rounded-md border bg-white px-4 py-2 text-xs" data-testid="mb-context-card">
            <span>BOQ qty <b className="font-mono">{num(context.data.boq_item.qty)}</b> {context.data.boq_item.unit}</span>
            <span>Executed <b className="font-mono">{num(context.data.executed_qty)}</b></span>
            <span>Balance <b className="font-mono">{num(context.data.balance_qty)}</b></span>
            <span>Rate <b className="font-mono">{inr(context.data.boq_item.rate)}</b></span>
          </div>
        )}
        {can("mb:write") && boqItemId && (
          <Button data-testid="mb-create-sheet-button" onClick={openCreate}><Plus className="mr-1.5 h-4 w-4" /> New measurement sheet</Button>
        )}
      </div>

      {sheets.isLoading ? <Empty label="Loading sheets…" /> : !sheets.data?.length ? (
        <Empty label="No measurement sheets for this item" hint="Record CPWD-23 style measurement entries (No × L × B × D × Nos). Submit → AE verifies → EE approves; approved quantities flow straight into RA bills." />
      ) : (
        <div className="rounded-lg border bg-white" data-testid="mb-sheets-table">
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>Sheet</TableHead><TableHead>Date</TableHead>
                <TableHead className="text-right">Prev</TableHead><TableHead className="text-right">Current</TableHead>
                <TableHead className="text-right">Cumulative</TableHead><TableHead className="text-right">Balance</TableHead>
                <TableHead>Status</TableHead><TableHead>Sign-offs</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sheets.data.map((s) => (
                <TableRow key={s.id} data-testid={`mb-sheet-row-${s.sheet_no}`}>
                  <TableCell className="font-mono text-xs font-semibold">{s.sheet_no}</TableCell>
                  <TableCell className="text-xs">{fmtDate(s.date)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{num(s.previous_qty)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums font-semibold">{num(s.current_qty)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{num(s.cumulative_qty)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{num(s.balance_qty)}</TableCell>
                  <TableCell>
                    <StatusBadge status={s.status} />
                    {s.rejection_note ? <p className="mt-1 max-w-40 text-[10px] text-red-700">{s.rejection_note}</p> : null}
                  </TableCell>
                  <TableCell className="text-[11px] text-muted-foreground">
                    {s.submitted_by_name ? <>JE {s.submitted_by_name}<br /></> : null}
                    {s.verified_by_name ? <>AE {s.verified_by_name}<br /></> : null}
                    {s.approved_by_name ? <>EE {s.approved_by_name}</> : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {["draft", "rejected"].includes(s.status) && can("mb:write") && <Button size="xs" variant="outline" data-testid={`mb-edit-${s.sheet_no}`} onClick={() => openEdit(s)}>Edit</Button>}
                      {["draft", "rejected"].includes(s.status) && can("mb:submit") && <Button size="xs" data-testid={`mb-submit-${s.sheet_no}`} onClick={() => run(() => apiPost(`/mb/sheets/${s.id}/submit`), "Sheet submitted")}>Submit</Button>}
                      {s.status === "submitted" && can("mb:verify") && <Button size="xs" data-testid={`mb-verify-${s.sheet_no}`} onClick={() => run(() => apiPost(`/mb/sheets/${s.id}/verify`), "Sheet verified")}>Verify</Button>}
                      {["submitted", "verified"].includes(s.status) && can("mb:approve") && <Button size="xs" data-testid={`mb-approve-${s.sheet_no}`} onClick={() => run(() => apiPost(`/mb/sheets/${s.id}/approve`), "Sheet approved — executed qty updated")}>Approve</Button>}
                      <a className={buttonVariants({ variant: "ghost", size: "icon-xs" })} href={`/api/reports/mb/${s.id}?format=pdf`} target="_blank" rel="noreferrer" data-testid={`mb-export-pdf-${s.sheet_no}`} title="Export PDF"><FileDown className="h-3.5 w-3.5" /></a>
                      <a className={buttonVariants({ variant: "ghost", size: "icon-xs" })} href={`/api/reports/mb/${s.id}?format=xlsx`} target="_blank" rel="noreferrer" data-testid={`mb-export-xlsx-${s.sheet_no}`} title="Export Excel"><FileSpreadsheet className="h-3.5 w-3.5" /></a>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* create / edit sheet dialog */}
      <Dialog open={createOpen || editSheet !== null} onOpenChange={(o) => { if (!o) { setCreateOpen(false); setEditSheet(null); } }}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-3xl" data-testid="mb-sheet-dialog">
          <DialogHeader><DialogTitle>{editSheet ? `Edit ${editSheet.sheet_no}` : "New measurement sheet"} — CPWD Form 23</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Date of measurement</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="mb-date-input" /></div>
              <div className="space-y-1.5"><Label>Remarks</Label><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="mb-remarks-input" /></div>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F1F5F9]">
                  <TableHead>Description</TableHead><TableHead className="text-right">L (m)</TableHead>
                  <TableHead className="text-right">B (m)</TableHead><TableHead className="text-right">D/H (m)</TableHead>
                  <TableHead className="text-right">Nos</TableHead><TableHead className="text-right">Qty</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell><Input value={r.description} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} data-testid={`mb-entry-desc-${i}`} /></TableCell>
                    <TableCell><Input className="text-right" type="number" value={r.length} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, length: e.target.value } : x))} data-testid={`mb-entry-l-${i}`} /></TableCell>
                    <TableCell><Input className="text-right" type="number" value={r.breadth} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, breadth: e.target.value } : x))} data-testid={`mb-entry-b-${i}`} /></TableCell>
                    <TableCell><Input className="text-right" type="number" value={r.depth} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, depth: e.target.value } : x))} data-testid={`mb-entry-d-${i}`} /></TableCell>
                    <TableCell><Input className="text-right" type="number" value={r.nos} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, nos: e.target.value } : x))} data-testid={`mb-entry-n-${i}`} /></TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{num(rowQty(r))}</TableCell>
                    <TableCell><Button size="icon-xs" variant="ghost" data-testid={`mb-entry-remove-${i}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between">
              <Button size="sm" variant="outline" data-testid="mb-add-entry-button" onClick={() => setRows((rs) => [...rs, { description: "", length: "", breadth: "", depth: "", nos: "1" }])}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Measurement row
              </Button>
              <span className="text-sm">Sheet quantity <Money value={rowsTotal} className="font-semibold" /> — <b className="font-mono">{num(rowsTotal)}</b> {current?.unit}</span>
            </div>
            <Button className="w-full" onClick={editSheet ? saveEdit : createSheet} data-testid="mb-save-sheet-button">
              {editSheet ? "Save sheet" : "Create sheet"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
