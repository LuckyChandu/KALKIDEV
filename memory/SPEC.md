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
