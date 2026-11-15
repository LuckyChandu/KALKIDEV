# ConstrucERP — living spec

Integrated construction ERP: estimation → BOQ → rate analysis → measurement book → contractor & client RA billing → accounting → registers → reports, plus document upload with AI item extraction and reference-match verification.

## Stack
FastAPI + Motor (Mongo) backend, all routes on `api_router` (/api). React 19 + Vite + Tailwind v4 + shadcn frontend. Routers in `backend/routers/*`, models `backend/models/erp.py` (TS mirror `frontend/src/lib/types.ts`). Central calc engine `backend/lib/calc.py` (Decimal, 2dp money / 3dp qty). Rollups `backend/lib/agg.py`.

## Auth & roles
Cookie session (`/api/auth/login|logout|me`). 14 roles, RBAC in `backend/lib/authz.py` (`require(perm)`). Contractor / client rep only see projects linked by `contractor_user_id` / `client_user_id` (others → 404). Segregation of duties: submitter cannot verify/approve own estimate, MB sheet or bill (403). Credentials: memory/test_credentials.md.

## Key flows
1. Estimate (draft) → add items (L×B×D×N or direct qty, rate from SOR library, rate analysis) → submit → verify (AE) → approve (EE/PM) → items materialise into `boq_items`.
2. MB sheet per BOQ item: entries → submit (JE) → verify (AE) → approve (EE). Approved sheets are locked; executed qty = sum of verified/approved sheets.
3. Contractor RA bill pre-fills from approved MB minus already-certified qty (ceiling enforced server-side, 422 on excess). Deductions from `tax_config` (retention 5, TDS 2, GST-TDS 2, cess 1). submit → check → approve → certify → payment (creates payment voucher).
4. Client bill: draft → submit → approve (client rep) → receipt voucher.
5. Documents: upload (PDF/XLSX/CSV/DOCX/JPG/PNG) → extract (CSV/XLSX local parser; PDF/images/DOCX via Gemini 2.5 Flash, Emergent LLM key) → match suggestions with confidence score (exact ≥92%, partial ≥55%) → human approve/reject/remap. Never auto-approved.
6. Reports: PDF (reportlab) + Excel (openpyxl) for BOQ, estimate/abstract, MB sheet, contractor bill, client bill, project cost, deviation.
7. Admin: users/roles, statutory tax config (effective dates), audit log.

## Seed data
3 projects: P-2026-001 Tech Park Bengaluru (12 BOQ items, 7 MB sheets — MB-007 submitted, RA-1 paid, RA-2 submitted, client bill approved), P-2026-002 Metro Mumbai (6 BOQ items), P-2026-003 NH-244 (completed, 4 BOQ items). 22 SOR/DSR/MoRTH reference items, 8 vouchers, 6 registers, 1 sample tender document (CSV) with 6 pending match suggestions.

## Added (iteration 2)
- Login: "Sign in as (role)" dropdown fills the matching login ID for all 14 roles.
- Revised estimates: POST /api/estimates/{id}/revise (approved only → draft v+1, same item ids); GET /api/estimates/{id}/compare (old vs new qty/rate/amount, change = added/removed/changed/same). Approving a revision updates the parent's BOQ rows in place and marks the parent "superseded".
- Report branding: GET/PUT /api/config/branding, POST/GET /api/config/branding/logo (stored at backend/uploads/branding_logo.png). All PDFs use org name, sub-heading, address, logo, signatories and footer note. Admin page → Report branding card.
- AI extraction parser decodes only the first JSON object (Gemini streaming can repeat the payload). Tested on a scanned PDF: 7/7 items read correctly.

## Added (iteration 3)
- SOR fields on reference_items: department, chapter, year, authority (+ source = SOR name, version). GET /api/references?department= returns that department's items plus common ones (empty department). Exact Match = schedule code AND unit both equal the library record (lib/doc_extract.match_kind).
- Project.department (picked from master departments); the estimate SOR picker filters by it.
- Revision BOQ report: GET /api/reports/revision/{estimate_id}?format=pdf|xlsx (prev/rev qty, qty diff, rate, amount diff, var %, history, signatures).
- Master data: /api/master (GET ?type=&search=, POST, PATCH), collection master_data; types department/material/account_head/client/vendor/employee/subcontractor. Page /master. Seeded by migrate_v3.py (idempotent).
- Secure estimate deletion: admin issues token (POST /estimates/{id}/delete-token, user:manage) → POST /estimates/{id}/delete?token= (soft delete, status "deleted") → admin revoke or roll back via POST /deletion-tokens/{id}/revoke. Approved estimates can't be deleted. All steps audited.
- Not built: GST returns/inventory, WBS tasks, department/project-level permissions, a full subcontractor module.

## v4 — WBS, Project Access, Subcontractors, GST & Inventory
- **Project access** (`project_access`, routers/access.py, lib/authz.access_level): admins grant/revoke read|write by user, department, designation or role per project (soft revoke, history kept, audited). A project with no active grants stays open to internal roles (backward compatible); once granted, non-matching staff get 404, read-only grantees get 403 on any non-GET call (request method captured via `capture_method` dependency on api_router). Admins always pass; contractor/client keep linked-project scope. Users now carry `department` + `designation` (editable in Admin → Users). UI: project tab "Access" (user:manage).
- **WBS & tasks** (`wbs_tasks`, routers/tasks.py): hierarchical auto codes (1, 1.1…), assignee, start/due, priority, status todo|in_progress|blocked|done, progress, optional BOQ link, change history, computed `overdue`/`days_overdue` (server date). Planners (task:write) edit everything; assignees may only update status/progress. UI: project tab "WBS & Tasks" + page /tasks (my / overdue).
- **Subcontractors** (`subcontracts`, `subcontract_bills`, routers/subcontracts.py): agreement with Master-Data subcontractor, scope, retention/TDS %, allocated BOQ qty×rate (total allocation per BOQ item ≤ BOQ qty). RA bills validated against balance qty; gross−retention−TDS=net; approve/reject (subcontract:approve, segregation of duties); pay (accounting:write) creates a payment voucher. Rollups: billed, paid, retention held, progress. Hidden from contractor/client/viewer.
- **GST & inventory** (`gst_invoices`, `stock_moves`, routers/gst.py, page /gst): purchase/sales invoices with GSTIN validation, rate ∈ {0,5,12,18,28}, CGST+SGST or IGST split, duplicate-invoice 409. Purchase lines linked to a material auto-receive stock. GSTR-1 / purchase-ITC registers, GSTR-3B summary with statutory ITC set-off order (IGST→IGST,CGST,SGST; CGST→CGST,IGST; SGST→SGST,IGST), Excel export `/api/gst/export.xlsx?month=YYYY-MM`. Stock = receipts − issues, weighted-average rate, issues cannot exceed balance. Project tab "Stock".
- Seed: `python migrate_v4.py` (idempotent) — user departments/designations, 5 WBS tasks + 1 purchase invoice on the oldest project.
- **Gantt timeline** (frontend TaskGantt.tsx): WBS tab Table/Timeline toggle; bars start→due with progress fill, red overdue + hatched slip to today, amber ring when the same assignee has overlapping open tasks, today line; scrolls horizontally on long programmes.
- **Reorder alerts** (`stock_levels`, PUT /api/inventory/min-level, GET /api/inventory/alerts): per-project minimum per material; stock rows return min_qty/low/shortfall (materials with a minimum but no receipts count as 0). Red banner on Stock tab + "Material reorder alerts" card on Dashboard (inventory:read roles only).
- **Purchase requests** (`purchase_requests`, routers/purchasing.py): PR-0001… created one-click from reorder alerts (Dashboard card + Stock tab, qty = shortfall) or manually; one open PR per project+material (409); approve/reject needs `purchase:approve` (PM, EE, admins) with segregation of duties; any stock receipt (GST purchase invoice or manual) fulfils open PRs oldest-first → status `received`. Stock rows/alerts carry `open_pr_no`. List also on GST & Inventory → Purchase requests.
- **Consumption check** (`material_norms`, GET /api/inventory/consumption): norm = material qty per BOQ unit (stock unit); theoretical = approved-MB executed qty × norm; compared with stock issued; status wastage (> +tol%), under_issued (< −tol%), within_limit, no_norm, no_progress; tolerance default 3%. Norm suggestions come from rate-analysis material components linked to a BOQ item (seed rate analyses are not linked, so none appear by default). Shown on project Stock tab.
- **Rate analysis → BOQ link** (POST /api/rate-analysis/{id}/link?boq_item_id=, estimate:write): units must match (422 otherwise); sets boq_item_id and auto-creates material norms from the RA's material components (existing norms kept). UI: Stock tab → Material norms → "Link & fill norms" (estimation roles).
- **SOR master tools** (adopted from uploaded construction_sor_master_library HTML; References page → "SOR master tools"): Chapter tree (schedule → chapter → items, expand/collapse), Validation audit (GET /api/references/validation: duplicate code, missing unit = critical; zero rate = high; short description = medium; no chapter = low), Compare editions (GET /api/references/compare?base=&target=: changed/same/added/removed, ₹ and % diff, unit-change flag), Import history (`reference_imports`, written by import + restore), JSON backup (GET /api/references/backup) and non-destructive restore (POST /api/references/restore, adds only missing items) — both config:manage. "Purge database" intentionally NOT adopted.
