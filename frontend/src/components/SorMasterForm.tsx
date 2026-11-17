import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiPost } from "@/lib/api";
import { Field, Pick } from "@/components/Pick";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SorMaster } from "@/lib/types";

const CATS = ["Building", "Road", "Water Supply", "Sewerage", "Electrical", "Bridge", "Irrigation", "Mechanical", "Other"].map((c) => ({ value: c, label: c }));
const EMPTY = { title: "", authority: "", state: "", department: "", category: "Building", code: "", year: "", revision: "", publication_date: "", effective_date: "", region: "", source_ref: "", remarks: "" };

export default function SorMasterForm({ open, onClose, onSaved, nextNo }: { open: boolean; onClose: () => void; onSaved: (m: SorMaster, proceed: boolean) => void; nextNo: string }) {
  const qc = useQueryClient();
  const [f, setF] = useState(EMPTY);
  const set = (k: keyof typeof EMPTY) => (v: string) => setF({ ...f, [k]: v });
  const save = useMutation({
    mutationFn: (proceed: boolean) => apiPost<SorMaster>("/sor-masters", f).then((m) => ({ m, proceed })),
    onSuccess: ({ m, proceed }) => { toast.success(`${m.record_no} saved`); qc.invalidateQueries({ queryKey: ["sor-masters"] }); setF(EMPTY); onSaved(m, proceed); },
    onError: (e: Error) => toast.error(e.message),
  });
  const ok = f.title.trim() && f.authority.trim() && f.year.trim() && f.category;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl" data-testid="sor-master-dialog">
        <DialogHeader>
          <DialogTitle>Register Master Schedule of Rates (SOR)</DialogTitle>
          <p className="text-xs text-muted-foreground">Create the master envelope before importing associated chapters and rate schedules · <b>NEW RECORD</b></p>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5"><Label>SOR Record ID (Auto)</Label><p className="flex h-9 items-center rounded-md border bg-slate-50 px-3 font-mono text-sm" data-testid="sor-master-id">{nextNo}</p></div>
          <div className="sm:col-span-2"><Field label="SOR Title / Document Name *" value={f.title} onChange={set("title")} testid="sor-master-title" placeholder="ISSR Volume-I Road & Bridge Works 2025" /></div>
          <Field label="Issuing Authority / Govt *" value={f.authority} onChange={set("authority")} testid="sor-master-authority" placeholder="PWD Maharashtra" />
          <Field label="State / Province" value={f.state} onChange={set("state")} testid="sor-master-state" />
          <Field label="Department / Wing" value={f.department} onChange={set("department")} testid="sor-master-department" />
          <Pick label="SOR Category *" value={f.category} onChange={set("category")} options={CATS} testid="sor-master-category" />
          <Field label="Code / Reference No." value={f.code} onChange={set("code")} testid="sor-master-code" />
          <Field label="Financial Year / Year *" value={f.year} onChange={set("year")} testid="sor-master-year" placeholder="2025-26" />
          <Field label="Revision / Edition No." value={f.revision} onChange={set("revision")} testid="sor-master-revision" />
          <Field label="Publication Date" type="date" value={f.publication_date} onChange={set("publication_date")} testid="sor-master-pubdate" />
          <Field label="Effective Date" type="date" value={f.effective_date} onChange={set("effective_date")} testid="sor-master-effdate" />
          <Field label="Applicable Area / Region" value={f.region} onChange={set("region")} testid="sor-master-region" />
          <div className="sm:col-span-2"><Field label="Original Source File / Gazetted Order Reference" value={f.source_ref} onChange={set("source_ref")} testid="sor-master-source" /></div>
          <div className="space-y-1.5 sm:col-span-3"><Label>Remarks & Technical Specifications Notes</Label><Textarea rows={3} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} data-testid="sor-master-remarks" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="sor-master-cancel">Cancel</Button>
          <Button variant="outline" disabled={!ok || save.isPending} onClick={() => save.mutate(false)} data-testid="sor-master-save">Save Master Record</Button>
          <Button disabled={!ok || save.isPending} onClick={() => save.mutate(true)} data-testid="sor-master-save-proceed">Save & Proceed to Upload</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
