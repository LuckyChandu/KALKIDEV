import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Pick } from "@/components/Pick";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface SorEditValues {
  chapter: string; item_no: string; sub_item: string; description: string; unit: string; rate: string;
  parent_code: string; hierarchy_level: string; validation_status: string;
}

export const LEVEL_OPTS = [
  { value: "main", label: "Main Item" }, { value: "sub", label: "Sub-Item" },
  { value: "nested", label: "Nested Sub-Item" }, { value: "chapter", label: "Chapter / Sub-head" },
];
const STATUS_OPTS = [{ value: "verified", label: "Verified" }, { value: "warning", label: "Warning" }, { value: "error", label: "Error" }];

/** Split "4.1.1(i)" → ["4.1.1", "(i)"]. */
export function splitCode(code: string): [string, string] {
  const m = /^(.*?)(\((?:[ivxlcdm]+|[a-z]|\d{1,2})\))?$/i.exec((code ?? "").trim());
  return [m?.[1] ?? code, m?.[2] ?? ""];
}

export default function SorEditDialog({ open, initial, onClose, onSave, saving, showStatus = true }: {
  open: boolean; initial: SorEditValues | null; onClose: () => void; onSave: (v: SorEditValues) => void; saving: boolean; showStatus?: boolean;
}) {
  const [v, setV] = useState<SorEditValues | null>(initial);
  useEffect(() => setV(initial), [initial]);
  if (!v) return null;
  const set = (p: Partial<SorEditValues>) => setV({ ...v, ...p });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="sor-edit-dialog">
        <DialogHeader><DialogTitle>Edit SOR Item Record</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-3"><Field label="Chapter" value={v.chapter} onChange={(x) => set({ chapter: x })} testid="sor-edit-chapter" /></div>
          <Field label="Item No." value={v.item_no} onChange={(x) => set({ item_no: x })} testid="sor-edit-item-no" placeholder="4.1.1" />
          <Field label="Sub-Item No." value={v.sub_item} onChange={(x) => set({ sub_item: x })} testid="sor-edit-sub-item" placeholder="(i)" />
          <Field label="Parent Item No." value={v.parent_code} onChange={(x) => set({ parent_code: x })} testid="sor-edit-parent" placeholder="4.1" />
          <div className="col-span-2 space-y-1.5 sm:col-span-3">
            <Label>Description & Detailed Specifications</Label>
            <Textarea rows={4} value={v.description} onChange={(e) => set({ description: e.target.value })} data-testid="sor-edit-description" />
          </div>
          <Field label="Unit of Measure (UOM)" value={v.unit} onChange={(x) => set({ unit: x })} testid="sor-edit-unit" />
          <Field label="Rate (₹)" type="number" value={v.rate} onChange={(x) => set({ rate: x })} testid="sor-edit-rate" />
          <Pick label="Hierarchy Level" value={v.hierarchy_level} onChange={(x) => set({ hierarchy_level: x })} options={LEVEL_OPTS} testid="sor-edit-level" />
          {showStatus ? <Pick label="Validation Status" value={v.validation_status} onChange={(x) => set({ validation_status: x })} options={STATUS_OPTS} testid="sor-edit-status" /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="sor-edit-cancel">Cancel</Button>
          <Button disabled={saving || !v.item_no.trim() || !v.description.trim()} onClick={() => onSave(v)} data-testid="sor-edit-save">Save Changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
