"""Shared Pydantic v2 models — every model here has a hand-written TS mirror in
frontend/src/lib/types.ts. Keep the two in sync in the same edit."""

import uuid
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, EmailStr, Field


def uuid_str() -> str:
    return str(uuid.uuid4())


def clean(doc: dict[str, Any] | None) -> dict[str, Any]:
    """Strip Mongo internals; normalise naive datetimes from BSON to aware UTC so the
    JSON payload always carries an offset JavaScript can parse."""
    if not doc:
        return {}
    doc.pop("_id", None)
    for key, value in doc.items():
        if isinstance(value, datetime) and value.tzinfo is None:
            doc[key] = value.replace(tzinfo=timezone.utc)
    return doc


# ---------------------------------------------------------------- auth / users

class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    id: str
    name: str
    email: str
    role: str
    role_label: str = ""
    permissions: list[str] = []
    org: str = "BuildCorp Infra Projects Pvt. Ltd."
    phone: str = ""
    department: str = ""
    designation: str = ""
    active: bool = True
    created_at: datetime | None = None


class LoginResponse(BaseModel):
    user: UserOut


class UserCreate(BaseModel):
    name: str
    email: EmailStr
    password: str
    role: str
    phone: str = ""
    department: str = ""
    designation: str = ""


class UserPatch(BaseModel):
    name: str | None = None
    role: str | None = None
    phone: str | None = None
    department: str | None = None
    designation: str | None = None
    active: bool | None = None
    password: str | None = None


# ---------------------------------------------------------------- reference library

class ReferenceItem(BaseModel):
    id: str = Field(default_factory=uuid_str)
    item_code: str
    description: str
    specification: str = ""
    unit: str
    base_rate: float = 0
    source: str = "DSR 2025"
    category: str = "General"
    department: str = ""
    chapter: str = ""
    year: str = ""
    authority: str = ""
    effective_from: str = ""
    version: str = "1.0"
    parent_code: str = ""
    is_heading: bool = False
    level: int = 1
    full_description: str = ""
    active: bool = True
    rate_history: list[dict[str, Any]] = []
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class ReferenceItemCreate(BaseModel):
    item_code: str
    description: str
    specification: str = ""
    unit: str
    base_rate: float = 0
    source: str = "DSR 2025"
    category: str = "General"
    department: str = ""
    chapter: str = ""
    year: str = ""
    authority: str = ""
    effective_from: str = ""
    parent_code: str = ""
    is_heading: bool = False


class MasterRecord(BaseModel):
    id: str = Field(default_factory=uuid_str)
    type: str  # department | material | account_head | client | vendor | employee | subcontractor
    code: str = ""
    name: str
    category: str = ""
    contact: str = ""
    details: str = ""
    active: bool = True
    created_by_name: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class MasterRecordCreate(BaseModel):
    type: str
    code: str = ""
    name: str
    category: str = ""
    contact: str = ""
    details: str = ""


class MasterRecordPatch(BaseModel):
    code: str | None = None
    name: str | None = None
    category: str | None = None
    contact: str | None = None
    details: str | None = None
    active: bool | None = None


class DeletionToken(BaseModel):
    id: str = Field(default_factory=uuid_str)
    token: str
    estimate_id: str
    estimate_no: str = ""
    status: str = "issued"  # issued | used | revoked | rolled_back
    issued_by_name: str = ""
    used_by_name: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class ReferenceItemPatch(BaseModel):
    base_rate: float | None = None
    description: str | None = None
    unit: str | None = None
    parent_code: str | None = None
    is_heading: bool | None = None
    chapter: str | None = None
    item_code: str | None = None
    sub_item: str | None = None
    hierarchy_level: str | None = None  # chapter | main | sub | nested
    validation_status: str | None = None  # verified | warning | error
    specification: str | None = None
    specification: str | None = None
    category: str | None = None
    active: bool | None = None


# ---------------------------------------------------------------- projects

class Project(BaseModel):
    id: str = Field(default_factory=uuid_str)
    code: str
    name: str
    client: str = ""
    client_user_id: str = ""
    contractor: str = ""
    contractor_user_id: str = ""
    agreement_no: str = ""
    work_order_no: str = ""
    admin_approval_no: str = ""
    tech_sanction_no: str = ""
    location: str = ""
    description: str = ""
    approved_cost: float = 0
    contract_value: float = 0
    start_date: str = ""
    completion_date: str = ""
    status: str = "active"  # active | on_hold | completed | archived
    department: str = ""
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class ProjectCreate(BaseModel):
    name: str
    department: str = ""
    client: str = ""
    client_user_id: str = ""
    contractor: str = ""
    contractor_user_id: str = ""
    agreement_no: str = ""
    work_order_no: str = ""
    admin_approval_no: str = ""
    tech_sanction_no: str = ""
    location: str = ""
    description: str = ""
    approved_cost: float = 0
    contract_value: float = 0
    start_date: str = ""
    completion_date: str = ""


class ProjectPatch(BaseModel):
    name: str | None = None
    department: str | None = None
    client: str | None = None
    client_user_id: str | None = None
    contractor: str | None = None
    contractor_user_id: str | None = None
    agreement_no: str | None = None
    work_order_no: str | None = None
    admin_approval_no: str | None = None
    tech_sanction_no: str | None = None
    location: str | None = None
    description: str | None = None
    approved_cost: float | None = None
    contract_value: float | None = None
    start_date: str | None = None
    completion_date: str | None = None
    status: str | None = None


# ---------------------------------------------------------------- estimates / BOQ

class EstimateItem(BaseModel):
    id: str = Field(default_factory=uuid_str)
    serial_no: int = 1
    department_item_code: str = ""
    sor_ref: str = ""
    description: str
    specification: str = ""
    unit: str
    length: float = 0
    breadth: float = 0
    height_depth: float = 0
    nos: float = 1
    calculated_qty: float = 0
    approved_rate: float = 0
    rate_source: str = "SOR"  # SOR | Rate Analysis | NS | Negotiated
    amount: float = 0
    remarks: str = ""
    doc_ref: str = ""  # verified reference / document traceability
    rate_analysis_id: str = ""


class EstimateItemCreate(BaseModel):
    department_item_code: str = ""
    sor_ref: str = ""
    description: str
    specification: str = ""
    unit: str
    length: float = 0
    breadth: float = 0
    height_depth: float = 0
    nos: float = 1
    calculated_qty: float | None = None
    approved_rate: float = 0
    rate_source: str = "SOR"
    remarks: str = ""
    doc_ref: str = ""


class EstimateItemPatch(BaseModel):
    department_item_code: str | None = None
    sor_ref: str | None = None
    description: str | None = None
    specification: str | None = None
    unit: str | None = None
    length: float | None = None
    breadth: float | None = None
    height_depth: float | None = None
    nos: float | None = None
    calculated_qty: float | None = None
    approved_rate: float | None = None
    rate_source: str | None = None
    remarks: str | None = None
    doc_ref: str | None = None


class Estimate(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str
    estimate_no: str = ""
    type: str = "detailed"  # detailed | preliminary | revised | supplementary | technical_sanction | admin_approval | variation | extra
    title: str = ""
    status: str = "draft"  # draft | pending_verification | verified | approved | rejected
    version: int = 1
    parent_estimate_id: str = ""
    items: list[EstimateItem] = []
    subtotal: float = 0
    contingency_pct: float = 3
    contingency: float = 0
    grand_total: float = 0
    submitted_by: str = ""
    submitted_by_name: str = ""
    verified_by: str = ""
    verified_by_name: str = ""
    approved_by: str = ""
    approved_by_name: str = ""
    approved_at: datetime | None = None
    rejection_note: str = ""
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))
    history: list[dict[str, Any]] = []


class EstimateCreate(BaseModel):
    project_id: str
    type: str = "detailed"
    title: str = ""
    contingency_pct: float = 3


# ---------------------------------------------------------------- rate analysis

class RateComponent(BaseModel):
    category: str = "material"  # material | labour | equipment | transport | lead_lift | other
    description: str
    unit: str = ""
    qty: float = 0
    rate: float = 0
    amount: float = 0


class RateAnalysisCreate(BaseModel):
    project_id: str = ""
    estimate_item_id: str = ""
    boq_item_id: str = ""
    title: str
    unit: str = ""
    components: list[RateComponent] = []
    wastage_pct: float = 0
    royalty: float = 0
    transport: float = 0
    loading_unloading: float = 0
    overhead_pct: float = 10
    profit_pct: float = 10
    tax_pct: float = 0
    cess_pct: float = 0
    remarks: str = ""


class RateAnalysis(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str = ""
    estimate_item_id: str = ""
    boq_item_id: str = ""
    title: str
    unit: str = ""
    components: list[RateComponent] = []
    wastage_pct: float = 0
    royalty: float = 0
    transport: float = 0
    loading_unloading: float = 0
    overhead_pct: float = 10
    profit_pct: float = 10
    tax_pct: float = 0
    cess_pct: float = 0
    subtotal_material: float = 0
    subtotal_labour: float = 0
    subtotal_equipment: float = 0
    subtotal_other: float = 0
    computed_rate: float = 0
    status: str = "draft"  # draft | applied
    remarks: str = ""
    created_by: str = ""
    created_by_name: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


# ---------------------------------------------------------------- measurement book

class MBEntry(BaseModel):
    id: str = Field(default_factory=uuid_str)
    no: int = 1
    description: str = ""
    length: float = 0
    breadth: float = 0
    depth: float = 0
    nos: float = 1
    qty: float = 0


class MeasurementSheet(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str
    boq_item_id: str
    sheet_no: str = ""
    mb_book_no: str = "MB-1"
    date: str = ""
    entries: list[MBEntry] = []
    previous_qty: float = 0
    current_qty: float = 0
    cumulative_qty: float = 0
    balance_qty: float = 0
    status: str = "draft"  # draft | submitted | verified | approved | rejected
    remarks: str = ""
    submitted_by: str = ""
    submitted_by_name: str = ""
    verified_by: str = ""
    verified_by_name: str = ""
    approved_by: str = ""
    approved_by_name: str = ""
    approved_at: datetime | None = None
    rejection_note: str = ""
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))
    history: list[dict[str, Any]] = []


class SheetCreate(BaseModel):
    project_id: str
    boq_item_id: str
    mb_book_no: str = "MB-1"
    date: str = ""
    remarks: str = ""
    entries: list[MBEntry] = []


class SheetEntryPatch(BaseModel):
    entries: list[MBEntry]
    remarks: str | None = None
    date: str | None = None


# ---------------------------------------------------------------- billing

class BillLine(BaseModel):
    id: str = Field(default_factory=uuid_str)
    boq_item_id: str = ""
    serial_no: int = 1
    item_code: str = ""
    description: str = ""
    unit: str = ""
    prev_qty: float = 0
    curr_qty: float = 0
    cum_qty: float = 0
    approved_qty: float = 0  # ceiling: approved MB cumulative minus previously certified
    rate: float = 0
    amount: float = 0
    source: str = "boq"  # boq | variation


class DeductionOther(BaseModel):
    label: str
    amount: float = 0


class BillDeductions(BaseModel):
    retention_pct: float = 0
    retention: float = 0
    tds_it_pct: float = 0
    tds_it: float = 0
    gst_tds_pct: float = 0
    gst_tds: float = 0
    labour_cess_pct: float = 0
    labour_cess: float = 0
    advance_recovery: float = 0
    others: list[DeductionOther] = []
    total: float = 0


class ContractorBill(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str
    bill_no: str = ""
    bill_type: str = "RA"  # RA | final
    ra_number: int = 1
    period_from: str = ""
    period_to: str = ""
    lines: list[BillLine] = []
    gross: float = 0
    deductions: BillDeductions = Field(default_factory=BillDeductions)
    net_payable: float = 0
    prev_certified_amount: float = 0
    status: str = "draft"  # draft | submitted | checked | approved | certified | rejected
    notes: str = ""
    submitted_by: str = ""
    submitted_by_name: str = ""
    checked_by: str = ""
    checked_by_name: str = ""
    approved_by: str = ""
    approved_by_name: str = ""
    certified_by: str = ""
    certified_by_name: str = ""
    certified_at: datetime | None = None
    paid_amount: float = 0
    payment_refs: list[str] = []
    rejection_note: str = ""
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))
    history: list[dict[str, Any]] = []


class ClientBillLine(BaseModel):
    id: str = Field(default_factory=uuid_str)
    boq_item_id: str = ""
    serial_no: int = 1
    item_code: str = ""
    description: str = ""
    unit: str = ""
    prev_qty: float = 0
    curr_qty: float = 0
    cum_qty: float = 0
    rate: float = 0
    amount: float = 0


class ClientBill(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str
    bill_no: str = ""
    bill_type: str = "RA"
    period_from: str = ""
    period_to: str = ""
    lines: list[ClientBillLine] = []
    gross: float = 0
    escalation: float = 0
    net_payable: float = 0
    prev_certified_amount: float = 0
    status: str = "draft"  # draft | submitted | approved | paid | rejected
    notes: str = ""
    submitted_by: str = ""
    submitted_by_name: str = ""
    approved_by: str = ""
    approved_by_name: str = ""
    paid_amount: float = 0
    rejection_note: str = ""
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))
    history: list[dict[str, Any]] = []


# ---------------------------------------------------------------- accounting

class VoucherCreate(BaseModel):
    voucher_type: str = "payment"  # payment | receipt | journal | credit_note | debit_note
    project_id: str = ""
    date: str = ""
    party: str = ""
    party_type: str = "other"  # contractor | client | supplier | statutory | other
    head: str = "expense"  # expense | income | asset | liability
    amount: float
    mode: str = "bank"  # cash | bank | adjustment
    narration: str = ""
    bill_ref: str = ""


class Voucher(BaseModel):
    id: str = Field(default_factory=uuid_str)
    voucher_no: str = ""
    voucher_type: str = "payment"
    project_id: str = ""
    project_name: str = ""
    date: str = ""
    party: str = ""
    party_type: str = "other"
    head: str = "expense"
    amount: float = 0
    mode: str = "bank"
    narration: str = ""
    bill_ref: str = ""
    created_by: str = ""
    created_by_name: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


# ---------------------------------------------------------------- registers

class RegisterColumn(BaseModel):
    key: str
    label: str
    type: str = "text"  # text | number | date


class RegisterEntry(BaseModel):
    id: str = Field(default_factory=uuid_str)
    date: str = ""
    values: dict[str, Any] = {}
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class RegisterCreate(BaseModel):
    project_id: str
    type: str = "custom"
    name: str
    columns: list[RegisterColumn] = []


class Register(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str
    project_name: str = ""
    type: str = "custom"
    name: str
    columns: list[RegisterColumn] = []
    entries: list[RegisterEntry] = []
    created_by: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class RegisterEntryCreate(BaseModel):
    date: str = ""
    values: dict[str, Any] = {}


# ---------------------------------------------------------------- documents & matches

class DocumentRec(BaseModel):
    id: str = Field(default_factory=uuid_str)
    project_id: str = ""
    project_name: str = ""
    title: str = ""
    filename: str = ""
    mime: str = ""
    ext: str = ""
    size: int = 0
    doc_type: str = "tender"  # tender | sor | drawing | specification | invoice | other
    status: str = "uploaded"  # uploaded | extracting | extracted | failed
    extractor: str = ""
    items_count: int = 0
    matched_count: int = 0
    verified_count: int = 0
    extracted_text: str = ""
    has_file: bool = False
    error: str = ""
    uploaded_by: str = ""
    uploaded_by_name: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


class DocumentItem(BaseModel):
    id: str = Field(default_factory=uuid_str)
    document_id: str
    serial_no: int = 1
    item_code: str = ""
    description: str = ""
    unit: str = ""
    quantity: float | None = None
    rate: float | None = None
    page_hint: str = ""


class MatchSuggestion(BaseModel):
    id: str = Field(default_factory=uuid_str)
    document_id: str
    doc_item_id: str
    doc_description: str = ""
    doc_item_code: str = ""
    reference_item_id: str = ""
    reference_code: str = ""
    reference_description: str = ""
    reference_unit: str = ""
    reference_rate: float | None = None
    score: float = 0
    kind: str = "unmatched"  # exact | partial | unmatched
    status: str = "pending"  # pending | approved | rejected
    reject_reason: str = ""
    verified_by: str = ""
    verified_by_name: str = ""
    verified_at: datetime | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))


# ---------------------------------------------------------------- config / audit

class TaxConfig(BaseModel):
    id: str = Field(default_factory=uuid_str)
    key: str
    label: str
    rate_pct: float
    applies_to: str = "contractor_bill"
    effective_from: str = ""
    source: str = ""
    updated_by: str = ""
    updated_by_name: str = ""
    updated_at: datetime | None = None


class Branding(BaseModel):
    org_name: str = "ConstrucERP — Integrated Construction Management"
    department: str = "Estimation | BOQ | Billing | Accounting"
    address: str = ""
    footer_note: str = ""
    signatories: list[str] = []
    has_logo: bool = False
    updated_by_name: str = ""


class BrandingPatch(BaseModel):
    org_name: str
    department: str = ""
    address: str = ""
    footer_note: str = ""
    signatories: list[str] = []


class TaxConfigPatch(BaseModel):
    rate_pct: float
    effective_from: str = ""
    source: str = ""


class AuditEntry(BaseModel):
    id: str = Field(default_factory=uuid_str)
    ts: datetime = Field(default_factory=lambda: datetime.now().replace(tzinfo=None))
    user_id: str = ""
    user_name: str = ""
    action: str = ""
    entity: str = ""
    entity_id: str = ""
    project_id: str = ""
    summary: str = ""


# ---------------------------------------------------------------- project access (grants)

class ProjectAccessCreate(BaseModel):
    scope_type: str  # user | department | designation | role
    scope_value: str
    access: str = "read"  # read | write


# ---------------------------------------------------------------- WBS / tasks

class WbsTaskCreate(BaseModel):
    title: str
    description: str = ""
    parent_id: str = ""
    assignee_id: str = ""
    start_date: str = ""
    due_date: str = ""
    priority: str = "medium"  # low | medium | high | critical
    boq_item_id: str = ""


class WbsTaskPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    assignee_id: str | None = None
    start_date: str | None = None
    due_date: str | None = None
    priority: str | None = None
    status: str | None = None  # todo | in_progress | blocked | done
    progress: float | None = None
    remark: str | None = None


# ---------------------------------------------------------------- subcontractors

class SubcontractItemIn(BaseModel):
    boq_item_id: str
    qty: float
    rate: float


class SubcontractCreate(BaseModel):
    subcontractor_id: str
    agreement_no: str
    agreement_date: str = ""
    scope: str = ""
    start_date: str = ""
    end_date: str = ""
    retention_pct: float = 5
    tds_pct: float = 1
    items: list[SubcontractItemIn] = []


class SubBillLineIn(BaseModel):
    item_index: int
    qty: float


class SubBillCreate(BaseModel):
    bill_date: str = ""
    remarks: str = ""
    lines: list[SubBillLineIn] = []


# ---------------------------------------------------------------- GST & inventory

class GstLineIn(BaseModel):
    description: str
    hsn: str = ""
    material_id: str = ""
    qty: float
    unit: str = ""
    rate: float
    gst_rate: float = 18


class GstInvoiceCreate(BaseModel):
    invoice_type: str  # purchase | sales
    project_id: str = ""
    invoice_no: str
    date: str = ""
    party: str
    party_gstin: str = ""
    interstate: bool = False
    lines: list[GstLineIn] = []


class StockMoveCreate(BaseModel):
    project_id: str
    material_id: str
    move_type: str  # in | out
    qty: float
    rate: float = 0
    date: str = ""
    ref: str = ""
    remarks: str = ""


class StockLevelSet(BaseModel):
    project_id: str
    material_id: str
    min_qty: float


class PurchaseRequestCreate(BaseModel):
    project_id: str
    material_id: str
    qty: float
    required_by: str = ""
    remarks: str = ""
    source: str = "manual"  # manual | reorder_alert


class MaterialNormCreate(BaseModel):
    project_id: str
    boq_item_id: str
    material_id: str
    qty_per_unit: float


class BulkIds(BaseModel):
    ids: list[str]


class SorStagingPatch(BaseModel):
    chapter: str | None = None
    item_no: str | None = None
    sub_item: str | None = None
    description: str | None = None
    unit: str | None = None
    rate: str | None = None
    parent_code: str | None = None
    hierarchy_level: str | None = None


class SorExtractRequest(BaseModel):
    file_id: str
    sor_master_id: str = ""
    schedule: str = ""
    department: str = ""
    preserve_hierarchy: bool = True
    merge_multiline: bool = True
    strict_rate: bool = True


class SorCommitRequest(BaseModel):
    ids: list[str] = []  # empty = all verified rows
    version: str = "1.0"
    effective_from: str = ""


class SorMasterCreate(BaseModel):
    title: str
    authority: str
    state: str = ""
    department: str = ""
    category: str
    code: str = ""
    year: str
    revision: str = ""
    publication_date: str = ""
    effective_date: str = ""
    region: str = ""
    source_ref: str = ""
    remarks: str = ""
