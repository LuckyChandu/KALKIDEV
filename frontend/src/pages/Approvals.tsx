import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/api";
import { fmtDate, inr, titleize } from "@/lib/format";
import { useHasPermission, useMe } from "@/lib/session";
import { Empty, LoadingRows, Money, PageHeader, StatusBadge } from "@/components/erp";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ApprovalItem } from "@/lib/types";

const PERM_FOR: Record<string, Record<string, string>> = {
  estimate: { verify: "estimate:verify", approve: "estimate:approve" },
  mb_sheet: { verify: "mb:verify", approve: "mb:approve" },
  contractor_bill: { check: "bill_contractor:verify", approve: "bill_contractor:approve", certify: "bill_contractor:certify" },
  client_bill: { approve: "bill_client:approve" },
  reference_match: { verify: "document:verify" },
};

const ENDPOINT: Record<string, Record<string, (id: string) => string>> = {
  estimate: { verify: (id) => `/estimates/${id}/verify`, approve: (id) => `/estimates/${id}/approve` },
  mb_sheet: { verify: (id) => `/mb/sheets/${id}/verify`, approve: (id) => `/mb/sheets/${id}/approve` },
  contractor_bill: { check: (id) => `/bills/contractor/${id}/check`, approve: (id) => `/bills/contractor/${id}/approve`, certify: (id) => `/bills/contractor/${id}/certify` },
  client_bill: { approve: (id) => `/bills/client/${id}/approve` },
};

export default function Approvals() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const can = useHasPermission();
  const queue = useQuery({ queryKey: ["approvals"], queryFn: () => apiGet<{ items: ApprovalItem[]; count: number }>("/approvals"), refetchInterval: 30_000 });

  const act = useMutation({
    mutationFn: ({ item }: { item: ApprovalItem }) =>
      apiPost(ENDPOINT[item.kind][item.action](item.id)),
    onSuccess: (_d, { item }) => {
      toast.success(`${item.kind_label} ${item.action} done`);
      qc.invalidateQueries({ queryKey: ["approvals"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["project"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = (queue.data?.items ?? []).filter((i) => i.kind !== "reference_match" || can("document:verify"));

  return (
    <div className="space-y-4">
      <PageHeader title="Approval Queue" subtitle="Everything awaiting the next workflow action — filtered to what your role may do" />
      {queue.isLoading ? <LoadingRows rows={6} /> : !rows.length ? (
        <Empty label="Queue is clear" hint="Submitted estimates, measurement sheets, RA bills and reference matches appear here for verification and approval." />
      ) : (
        <div className="rounded-lg border bg-white" data-testid="approvals-table">
          <Table>
            <TableHeader>
              <TableRow className="bg-[#F1F5F9]">
                <TableHead>Type</TableHead><TableHead>Item</TableHead><TableHead>Project</TableHead>
                <TableHead>Stage</TableHead><TableHead className="text-right">Amount</TableHead>
                <TableHead>Waiting since</TableHead><TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item, idx) => {
                const perm = PERM_FOR[item.kind]?.[item.action];
                const canAct = perm ? can(perm) : false;
                return (
                  <TableRow key={`${item.kind}-${item.id}-${idx}`} data-testid={`approval-row-${item.kind}-${idx}`}>
                    <TableCell><StatusBadge status={item.kind === "reference_match" ? "pending" : "submitted"} /><span className="ml-1.5 text-xs">{item.kind_label}</span></TableCell>
                    <TableCell className="max-w-72 text-xs">{item.kind === "reference_match" ? <Link to="/documents" className="text-[#0284C7] hover:underline" data-testid="approval-docs-link">{item.label}</Link> : item.label}<br /><span className="text-muted-foreground">by {item.actor || "—"}</span></TableCell>
                    <TableCell className="max-w-56 text-xs">{item.project_id ? <Link className="text-[#0284C7] hover:underline" to={`/projects/${item.project_id}`} data-testid={`approval-project-link-${idx}`}>{item.project_name}</Link> : "—"}</TableCell>
                    <TableCell className="text-xs">{item.stage}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{item.amount !== null && item.amount !== undefined ? inr(item.amount) : "—"}</TableCell>
                    <TableCell className="text-xs">{fmtDate(item.created_at)}</TableCell>
                    <TableCell className="text-right">
                      {item.kind === "reference_match" ? (
                        <Link to="/documents"><Button size="xs" variant="outline" data-testid="approval-goto-documents">Verify matches</Button></Link>
                      ) : canAct && item.action ? (
                        <Button size="xs" data-testid={`approval-action-${item.kind}-${idx}`} disabled={act.isPending} onClick={() => act.mutate({ item })}>
                          {titleize(item.action)}
                        </Button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground" data-testid="approval-no-permission">{perm ? `Needs ${perm.split(":")[1]} role` : "—"}</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Signed in as <b>{me?.name}</b> ({me?.role_label}) — segregation of duties prevents you from approving records you submitted yourself.</p>
    </div>
  );
}
