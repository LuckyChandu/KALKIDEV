import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShoppingCart } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, num } from "@/lib/format";
import { useHasPermission } from "@/lib/session";
import { LoadingRows, StatusBadge } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PurchaseRequest, PurchaseRequestCreate } from "@/lib/types";

/** Shared mutation: one-click PR from a reorder alert (qty = shortfall). */
export function useRaisePr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PurchaseRequestCreate) => apiPost<PurchaseRequest>("/purchase-requests", body),
    onSuccess: (pr) => {
      toast.success(`${pr.pr_no} raised — ${num(pr.qty)} ${pr.unit} ${pr.material_name}`);
      for (const k of ["purchase-requests", "stock", "stock-alerts"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function RaisePrButton({ projectId, materialId, shortfall, testid }: { projectId: string; materialId: string; shortfall: number; testid: string }) {
  const raise = useRaisePr();
  return (
    <Button size="xs" variant="outline" disabled={raise.isPending || shortfall <= 0} data-testid={testid}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); raise.mutate({ project_id: projectId, material_id: materialId, qty: shortfall, source: "reorder_alert", remarks: "Raised from reorder alert" }); }}>
      <ShoppingCart className="mr-1 h-3 w-3" /> Raise PR
    </Button>
  );
}

export default function PurchaseRequests({ projectId }: { projectId?: string }) {
  const qc = useQueryClient();
  const can = useHasPermission();
  const prs = useQuery({
    queryKey: ["purchase-requests", projectId ?? "all"],
    queryFn: () => apiGet<PurchaseRequest[]>(`/purchase-requests${projectId ? `?project_id=${projectId}` : ""}`),
  });
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "approve" | "reject" }) => apiPost<PurchaseRequest>(`/purchase-requests/${id}/${action}`),
    onSuccess: (pr) => { toast.success(`${pr.pr_no} ${pr.status}`); qc.invalidateQueries({ queryKey: ["purchase-requests"] }); qc.invalidateQueries({ queryKey: ["stock"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="rounded-lg border bg-white" data-testid="purchase-requests">
      <div className="border-b px-4 py-3">
        <h3 className="font-heading text-sm font-bold">Purchase requests</h3>
        <p className="text-[11px] text-muted-foreground">Approved requests close automatically when the material is received (GST purchase invoice or stock receipt).</p>
      </div>
      {prs.isLoading ? <div className="p-4"><LoadingRows /></div> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow className="bg-[#F1F5F9]"><TableHead>PR</TableHead>{projectId ? null : <TableHead>Project</TableHead>}<TableHead>Material</TableHead><TableHead className="text-right">Requested</TableHead><TableHead className="text-right">Received</TableHead><TableHead>Raised</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {(prs.data ?? []).map((p) => (
                <TableRow key={p.id} data-testid={`pr-row-${p.pr_no}`}>
                  <TableCell className="font-mono text-xs font-semibold">{p.pr_no}{p.source === "reorder_alert" ? <span className="ml-1 rounded bg-red-50 px-1 text-[10px] font-normal text-red-700">alert</span> : null}</TableCell>
                  {projectId ? null : <TableCell className="font-mono text-xs">{p.project_code}</TableCell>}
                  <TableCell className="text-xs">{p.material_name}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{num(p.qty)} {p.unit}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{num(p.received_qty)}{p.last_receipt_ref ? <span className="block text-[10px] text-muted-foreground">{p.last_receipt_ref}</span> : null}</TableCell>
                  <TableCell className="text-xs">{p.requested_by_name} · {fmtDate(p.created_at)}</TableCell>
                  <TableCell><StatusBadge status={p.status} testid={`pr-status-${p.pr_no}`} />{p.decided_by_name ? <span className="block text-[10px] text-muted-foreground">by {p.decided_by_name}</span> : null}</TableCell>
                  <TableCell className="space-x-1 text-right">
                    {p.status === "pending" && can("purchase:approve") ? <>
                      <Button size="xs" onClick={() => decide.mutate({ id: p.id, action: "approve" })} data-testid={`pr-approve-${p.pr_no}`}>Approve</Button>
                      <Button size="xs" variant="outline" onClick={() => decide.mutate({ id: p.id, action: "reject" })} data-testid={`pr-reject-${p.pr_no}`}>Reject</Button>
                    </> : null}
                  </TableCell>
                </TableRow>
              ))}
              {!prs.data?.length ? <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">No purchase requests yet.</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
