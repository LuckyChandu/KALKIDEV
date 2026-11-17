// Hand-written mirrors of the Pydantic models in backend/models/erp.py — nothing infers
// across the HTTP boundary, so keep both sides in sync in the same edit.

export interface UserOut {
  id: string;
  name: string;
  email: string;
  role: string;
  role_label: string;
  permissions: string[];
  org: string;
  phone: string;
  department: string;
  designation: string;
  active: boolean;
  created_at: string | null;
}

export interface LoginResponse {
  user: UserOut;
}

export interface HistoryEntry {
  action: string;
  by: string;
  at: string;
  note: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  client: string;
  client_user_id: string;
  contractor: string;
  contractor_user_id: string;
  agreement_no: string;
  work_order_no: string;
  admin_approval_no: string;
  tech_sanction_no: string;
  location: string;
  description: string;
  approved_cost: number;
  contract_value: number;
  start_date: string;
  completion_date: string;
  status: string;
  department: string;
  created_by: string;
  created_at: string;
}

export interface MasterRecord {
  id: string;
  type: string;
  code: string;
  name: string;
  category: string;
  contact: string;
  details: string;
  active: boolean;
  created_by_name: string;
  created_at: string;
}

export interface DeletionToken {
  id: string;
  token: string;
  estimate_id: string;
  estimate_no: string;
  status: string;
  issued_by_name: string;
  used_by_name: string;
  created_at: string;
}

export interface ProjectFinancials {
  boq_value: number;
  executed_value: number;
  certified_value: number;
  certified_gross: number;
  contractor_payable: number;
  client_certified: number;
  payments_out: number;
  receipts_in: number;
  expenses: number;
  incomes: number;
  receivable: number;
  payable: number;
  physical_pct: number;
  financial_pct: number;
  bill_count: number;
  submitted_bills: number;
  approved_bills: number;
  estimate_count: number;
  open_mb: number;
  pending_bills: number;
  boq_items: number;
}

export interface ProjectRow {
  project: Project;
  financials: ProjectFinancials;
}

export interface BoqItem {
  id: string;
  project_id: string;
  estimate_id: string;
  estimate_item_id: string;
  serial_no: number;
  item_code: string;
  description: string;
  unit: string;
  qty: number;
  rate: number;
  amount: number;
  rate_source: string;
  doc_ref: string;
  is_variation: boolean;
  active: boolean;
  executed_qty?: number;
}

export interface EstimateItem {
  id: string;
  serial_no: number;
  department_item_code: string;
  sor_ref: string;
  description: string;
  specification: string;
  unit: string;
  length: number;
  breadth: number;
  height_depth: number;
  nos: number;
  calculated_qty: number;
  approved_rate: number;
  rate_source: string;
  amount: number;
  remarks: string;
  doc_ref: string;
  rate_analysis_id: string;
}

export interface Estimate {
  id: string;
  project_id: string;
  estimate_no: string;
  type: string;
  title: string;
  status: string;
  version: number;
  parent_estimate_id: string;
  items: EstimateItem[];
  subtotal: number;
  contingency_pct: number;
  contingency: number;
  grand_total: number;
  submitted_by: string;
  submitted_by_name: string;
  verified_by: string;
  verified_by_name: string;
  approved_by: string;
  approved_by_name: string;
  approved_at: string | null;
  rejection_note: string;
  created_by: string;
  created_at: string;
  history: HistoryEntry[];
}

export interface RateComponent {
  category: string;
  description: string;
  unit: string;
  qty: number;
  rate: number;
  amount: number;
}

export interface RateAnalysis {
  id: string;
  project_id: string;
  estimate_item_id: string;
  boq_item_id: string;
  title: string;
  unit: string;
  components: RateComponent[];
  wastage_pct: number;
  royalty: number;
  transport: number;
  loading_unloading: number;
  overhead_pct: number;
  profit_pct: number;
  tax_pct: number;
  cess_pct: number;
  subtotal_material: number;
  subtotal_labour: number;
  subtotal_equipment: number;
  subtotal_other: number;
  computed_rate: number;
  status: string;
  remarks: string;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

export interface MBEntry {
  id: string;
  no: number;
  description: string;
  length: number;
  breadth: number;
  depth: number;
  nos: number;
  qty: number;
}

export interface MeasurementSheet {
  id: string;
  project_id: string;
  boq_item_id: string;
  sheet_no: string;
  mb_book_no: string;
  date: string;
  entries: MBEntry[];
  previous_qty: number;
  current_qty: number;
  cumulative_qty: number;
  balance_qty: number;
  status: string;
  remarks: string;
  submitted_by: string;
  submitted_by_name: string;
  verified_by: string;
  verified_by_name: string;
  approved_by: string;
  approved_by_name: string;
  approved_at: string | null;
  rejection_note: string;
  created_by: string;
  created_at: string;
  history: HistoryEntry[];
}

export interface SheetContext {
  boq_item: BoqItem;
  executed_qty: number;
  balance_qty: number;
}

export interface BillLine {
  id: string;
  boq_item_id: string;
  serial_no: number;
  item_code: string;
  description: string;
  unit: string;
  prev_qty: number;
  curr_qty: number;
  cum_qty: number;
  approved_qty: number;
  rate: number;
  amount: number;
  source: string;
}

export interface DeductionOther {
  label: string;
  amount: number;
}

export interface BillDeductions {
  retention_pct: number;
  retention: number;
  tds_it_pct: number;
  tds_it: number;
  gst_tds_pct: number;
  gst_tds: number;
  labour_cess_pct: number;
  labour_cess: number;
  advance_recovery: number;
  others: DeductionOther[];
  total: number;
}

export interface ContractorBill {
  id: string;
  project_id: string;
  bill_no: string;
  bill_type: string;
  ra_number: number;
  period_from: string;
  period_to: string;
  lines: BillLine[];
  gross: number;
  deductions: BillDeductions;
  net_payable: number;
  prev_certified_amount: number;
  status: string;
  notes: string;
  submitted_by: string;
  submitted_by_name: string;
  checked_by: string;
  checked_by_name: string;
  approved_by: string;
  approved_by_name: string;
  certified_by: string;
  certified_by_name: string;
  certified_at: string | null;
  paid_amount: number;
  payment_refs: string[];
  rejection_note: string;
  created_by: string;
  created_at: string;
  history: HistoryEntry[];
}

export interface ClientBillLine {
  id: string;
  boq_item_id: string;
  serial_no: number;
  item_code: string;
  description: string;
  unit: string;
  prev_qty: number;
  curr_qty: number;
  cum_qty: number;
  rate: number;
  amount: number;
}

export interface ClientBill {
  id: string;
  project_id: string;
  bill_no: string;
  bill_type: string;
  period_from: string;
  period_to: string;
  lines: ClientBillLine[];
  gross: number;
  escalation: number;
  net_payable: number;
  prev_certified_amount: number;
  status: string;
  notes: string;
  submitted_by: string;
  submitted_by_name: string;
  approved_by: string;
  approved_by_name: string;
  paid_amount: number;
  rejection_note: string;
  created_by: string;
  created_at: string;
  history: HistoryEntry[];
}

export interface NextBillPrefill {
  bill_no: string;
  ra_number: number;
  lines: BillLine[];
  prev_certified_amount: number;
  tax_rates: Record<string, number>;
}

export interface NextClientBillPrefill {
  bill_no: string;
  lines: BillLine[];
  prev_certified_amount: number;
}

export interface Voucher {
  id: string;
  voucher_no: string;
  voucher_type: string;
  project_id: string;
  project_name: string;
  date: string;
  party: string;
  party_type: string;
  head: string;
  amount: number;
  mode: string;
  narration: string;
  bill_ref: string;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

export interface LedgerResponse {
  entries: (Voucher & { balance: number; signed: number })[];
  closing_balance: number;
}

export interface AccountingSummary {
  receivable: number;
  payable: number;
  income: number;
  expense: number;
  cash_in: number;
  cash_out: number;
  by_project: { project_id: string; code: string; name: string; budget: number; actual: number; variance: number }[];
}

export interface RegisterColumn {
  key: string;
  label: string;
  type: string;
}

export interface RegisterEntry {
  id: string;
  date: string;
  values: Record<string, string | number>;
  created_by: string;
  created_at: string;
}

export interface Register {
  id: string;
  project_id: string;
  project_name: string;
  type: string;
  name: string;
  columns: RegisterColumn[];
  entries: RegisterEntry[];
  created_by: string;
  created_at: string;
}

export interface RegisterTemplate {
  type: string;
  name: string;
  columns: RegisterColumn[];
}

export interface ReferenceItem {
  id: string;
  item_code: string;
  description: string;
  specification: string;
  unit: string;
  base_rate: number;
  source: string;
  category: string;
  department: string;
  chapter: string;
  year: string;
  authority: string;
  effective_from: string;
  version: string;
  parent_code: string;
  is_heading: boolean;
  level: number;
  full_description: string;
  sub_item?: string;
  hierarchy_level?: string;
  validation_status?: string;
  active: boolean;
  rate_history: { rate: number; effective_from: string; changed_by: string; changed_at: string }[];
  created_at: string;
}

export interface DocumentRec {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  filename: string;
  mime: string;
  ext: string;
  size: number;
  doc_type: string;
  status: string;
  extractor: string;
  items_count: number;
  matched_count: number;
  verified_count: number;
  extracted_text: string;
  has_file: boolean;
  error: string;
  uploaded_by: string;
  uploaded_by_name: string;
  created_at: string;
}

export interface MatchSuggestion {
  id: string;
  document_id: string;
  doc_item_id: string;
  doc_description: string;
  doc_item_code: string;
  reference_item_id: string;
  reference_code: string;
  reference_description: string;
  reference_unit: string;
  reference_rate: number | null;
  score: number;
  kind: string;
  status: string;
  reject_reason: string;
  verified_by: string;
  verified_by_name: string;
  verified_at: string | null;
  created_at: string;
}

export interface DocumentItem {
  id: string;
  document_id: string;
  serial_no: number;
  item_code: string;
  description: string;
  unit: string;
  quantity: number | null;
  rate: number | null;
  page_hint: string;
  match?: MatchSuggestion;
}

export interface DocumentBundle {
  document: DocumentRec;
  items: DocumentItem[];
  matches: MatchSuggestion[];
}

export interface AuditEntry {
  id: string;
  ts: string;
  user_id: string;
  user_name: string;
  action: string;
  entity: string;
  entity_id: string;
  project_id: string;
  summary: string;
}

export interface TaxConfig {
  id: string;
  key: string;
  label: string;
  rate_pct: number;
  applies_to: string;
  effective_from: string;
  source: string;
  updated_by: string;
  updated_by_name: string;
  updated_at: string | null;
}

export interface DashboardProject {
  id: string;
  code: string;
  name: string;
  status: string;
  client: string;
  contractor: string;
  contract_value: number;
  estimated_value: number;
  executed_value: number;
  certified_value: number;
  physical_pct: number;
  financial_pct: number;
  receivable: number;
  payable: number;
  open_mb: number;
  pending_bills: number;
  start_date: string;
  completion_date: string;
}

export interface DashboardData {
  kpis: {
    total_projects: number;
    active_projects: number;
    completed_projects: number;
    contract_value: number;
    estimated_value: number;
    executed_value: number;
    certified_value: number;
    payments_released: number;
    receivables: number;
    payables: number;
    bills_submitted: number;
    bills_approved: number;
    physical_progress: number;
    financial_progress: number;
  };
  projects: DashboardProject[];
  scurve: { month: string; executed: number; certified: number; planned: number }[];
  expenses_by_project: { name: string; amount: number }[];
  bill_status_counts: Record<string, number>;
  tax_rates: Record<string, number>;
}

export interface EstimateCompareRow {
  item_id: string;
  description: string;
  unit: string;
  item_code: string;
  old_qty: number;
  new_qty: number;
  old_rate: number;
  new_rate: number;
  old_amount: number;
  new_amount: number;
  diff_amount: number;
  change: string;
}

export interface EstimateCompare {
  old: { id: string; estimate_no: string; version: number; grand_total: number };
  new: { id: string; estimate_no: string; version: number; grand_total: number };
  rows: EstimateCompareRow[];
  diff_total: number;
}

export interface Branding {
  org_name: string;
  department: string;
  address: string;
  footer_note: string;
  signatories: string[];
  has_logo: boolean;
  updated_by_name: string;
}

export interface ApprovalItem {
  kind: string;
  kind_label: string;
  id: string;
  project_id: string;
  project_name: string;
  label: string;
  stage: string;
  action: string;
  amount: number | null;
  created_at: string | null;
  actor: string;
}


// ---------------------------------------------------------------- v4: access, WBS, subcontracts, GST, inventory

export interface DirectoryUser { id: string; name: string; role: string; role_label: string; department: string; designation: string }

export interface ProjectAccessGrant {
  id: string; project_id: string; scope_type: "user" | "department" | "designation" | "role"; scope_value: string;
  scope_label: string; access: "read" | "write"; active: boolean; granted_by_name: string; created_at: string;
  revoked_by_name: string; revoked_at: string | null;
}

export interface TaskHistory { ts: string; by: string; change: string }
export interface WbsTask {
  id: string; project_id: string; wbs_code: string; level: number; parent_id: string; title: string; description: string;
  assignee_id: string; assignee_name: string; start_date: string; due_date: string;
  priority: "low" | "medium" | "high" | "critical"; status: "todo" | "in_progress" | "blocked" | "done";
  progress: number; boq_item_id: string; boq_label: string; created_by_name: string; history: TaskHistory[];
  overdue: boolean; days_overdue: number;
}

export interface SubcontractItem { boq_item_id: string; serial_no: number; description: string; unit: string; qty: number; rate: number; amount: number; billed_qty: number; balance_qty: number }
export interface SubBillLine { item_index: number; description: string; unit: string; qty: number; rate: number; amount: number }
export interface SubBill {
  id: string; subcontract_id: string; bill_no: string; bill_date: string; remarks: string; lines: SubBillLine[];
  gross: number; retention: number; tds: number; net: number; status: string; created_by_name: string;
  approved_by_name: string; voucher_no: string;
}
export interface Subcontract {
  id: string; project_id: string; subcontractor_id: string; subcontractor_name: string; trade: string; agreement_no: string;
  agreement_date: string; scope: string; start_date: string; end_date: string; retention_pct: number; tds_pct: number;
  items: SubcontractItem[]; contract_value: number; status: string; created_by_name: string; bills: SubBill[];
  billed_amount: number; paid_amount: number; retention_held: number; progress_pct: number;
}

export interface GstLine { description: string; hsn: string; material_id: string; qty: number; unit: string; rate: number; gst_rate: number; taxable: number; tax: number }
export interface GstInvoice {
  id: string; invoice_type: "purchase" | "sales"; project_id: string; project_name: string; invoice_no: string; date: string;
  month: string; party: string; party_gstin: string; interstate: boolean; lines: GstLine[]; taxable: number; cgst: number;
  sgst: number; igst: number; total_tax: number; total: number; created_by_name: string;
}
export interface GstHeads { taxable: number; cgst: number; sgst: number; igst: number; total_tax: number; total: number; count: number }
export interface GstSummary {
  month: string; output: GstHeads; itc: GstHeads; net_payable: { cgst: number; sgst: number; igst: number; total: number };
  itc_carry_forward: { cgst: number; sgst: number; igst: number }; sales_by_rate: { gst_rate: number; taxable: number; tax: number }[];
}
export interface StockRow { project_id: string; material_id: string; material_name: string; unit: string; received: number; issued: number; balance: number; avg_rate: number; value: number; in_value: number; min_qty: number; low: boolean; shortfall: number; open_pr_no: string }
export interface StockAlert extends StockRow { project_code: string }
export interface StockLevelSet { project_id: string; material_id: string; min_qty: number }
export interface StockMove { id: string; project_id: string; material_id: string; material_name: string; unit: string; move_type: "in" | "out"; qty: number; rate: number; value: number; date: string; ref: string; remarks: string; created_by_name: string }

export interface PurchaseRequest {
  id: string; pr_no: string; project_id: string; project_code: string; material_id: string; material_name: string; unit: string;
  qty: number; received_qty: number; required_by: string; remarks: string; source: "manual" | "reorder_alert";
  status: "pending" | "approved" | "rejected" | "received"; requested_by_name: string; created_at: string;
  decided_by_name: string; decided_at: string | null; last_receipt_ref: string;
}
export interface PurchaseRequestCreate { project_id: string; material_id: string; qty: number; required_by?: string; remarks?: string; source: "manual" | "reorder_alert" }
export interface MaterialNorm { id: string; project_id: string; boq_item_id: string; material_id: string; material_name: string; qty_per_unit: number; boq_serial: number; boq_description: string; boq_unit: string }
export interface NormSuggestion { boq_item_id: string; boq_serial: number; material_id: string; material_name: string; qty_per_unit: number; component: string; component_unit: string; rate_analysis: string }
export interface ConsumptionLine { boq_serial: number; boq_description: string; boq_unit: string; executed_qty: number; qty_per_unit: number; theoretical: number }
export interface ConsumptionRow {
  material_id: string; material_name: string; unit: string; theoretical: number; issued: number; variance: number;
  variance_pct: number | null; status: "wastage" | "under_issued" | "no_norm" | "within_limit" | "no_progress"; lines: ConsumptionLine[];
}
export interface ConsumptionReport { tolerance_pct: number; rows: ConsumptionRow[] }

export interface SorIssue { id: string; item_code: string; source: string; severity: "critical" | "high" | "medium" | "low"; issue: string; snippet: string }
export interface SorValidation { checked: number; issues: SorIssue[]; counts: Record<string, number> }
export interface SorCompareRow { base_id: string; target_id: string; item_code: string; description: string; unit: string; base_rate: number | null; target_rate: number | null; diff: number | null; pct: number | null; status: "changed" | "same" | "added" | "removed"; unit_changed: boolean }
export interface SorCompare { base: string; target: string; rows: SorCompareRow[]; counts: Record<string, number> }
export interface SorImport { id: string; ts: string; file_name: string; source: string; processed: number; imported: number; skipped: number; warnings: number; by: string; notes: string }

export interface SorStagingRow {
  id: string; seq: number; schedule: string; department: string; file_name: string; chapter: string; item_no: string; sub_item: string;
  item_code: string; parent_code: string; description: string; unit: string; rate_raw: string; rate: number; rate_leftover: string;
  hierarchy_level: string; is_heading: boolean; status: "verified" | "warning" | "error"; messages: string[];
}
export interface SorStagingList { rows: SorStagingRow[]; counts: Record<string, number>; total: number }
export interface SorFileInfo { id: string; file_name: string; size_mb: number; format: string; pages: number; rows: number; text_layer: boolean }

export interface SorMaster {
  id: string; record_no: string; title: string; authority: string; state: string; department: string; category: string; code: string;
  year: string; revision: string; publication_date: string; effective_date: string; region: string; source_ref: string; remarks: string;
  created_by: string; item_count: number;
}
