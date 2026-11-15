import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { LoadingRows, PageHeader } from "@/components/erp";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Register } from "@/lib/types";

export default function Registers() {
  const [selected, setSelected] = useState<Register | null>(null);
  const registers = useQuery({ queryKey: ["registers", "all"], queryFn: () => apiGet<Register[]>("/registers") });

  return (
    <div className="space-y-4">
      <PageHeader title="Construction Registers" subtitle="CPWD-style site registers — entries recorded in the project workspace appear here across the portfolio" />
      {registers.isLoading ? <LoadingRows rows={6} /> : (
        <div className="rounded-lg border bg-white" data-testid="registers-table">
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>Register</TableHead><TableHead>Type</TableHead><TableHead>Project</TableHead>
                <TableHead className="text-right">Entries</TableHead><TableHead>Latest entry</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(registers.data ?? []).map((r) => (
                <TableRow key={r.id} className="cursor-pointer hover:bg-slate-50" data-testid={`register-row-${r.type}`} onClick={() => setSelected(r)}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell className="text-xs">{r.type}</TableCell>
                  <TableCell className="max-w-72 truncate text-xs">{r.project_name}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{r.entries.length}</TableCell>
                  <TableCell className="text-xs">{r.entries.length ? fmtDate(r.entries[r.entries.length - 1].date) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Dialog open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-3xl" data-testid="register-view-dialog">
          <DialogHeader><DialogTitle>{selected?.name}</DialogTitle></DialogHeader>
          {selected && (
            <div className="overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-[#F1F5F9]">
                    <TableHead>Date</TableHead>
                    {selected.columns.map((c) => <TableHead key={c.key}>{c.label}</TableHead>)}
                    <TableHead>By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selected.entries.map((e) => (
                    <TableRow key={e.id} data-testid="register-view-entry">
                      <TableCell className="text-xs">{fmtDate(e.date)}</TableCell>
                      {selected.columns.map((c) => <TableCell key={c.key} className="text-xs font-mono tabular-nums">{String(e.values[c.key] ?? "—")}</TableCell>)}
                      <TableCell className="text-xs">{e.created_by}</TableCell>
                    </TableRow>
                  ))}
                  {!selected.entries.length ? <TableRow><TableCell colSpan={selected.columns.length + 2} className="py-6 text-center text-sm text-muted-foreground">No entries yet.</TableCell></TableRow> : null}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
