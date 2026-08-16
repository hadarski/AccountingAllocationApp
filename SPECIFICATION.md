# Accounting Allocation App - Specification

## 1. Purpose

The Accounting Allocation App calculates and visualizes recognition amounts from uploaded instruction and transaction data.

Primary goals:
- Allow users to upload instructions and transactions from CSV files.
- Compute recognized amount per deal over a selected reporting period.
- Show KPI and chart views for business analysis.
- Provide a detailed, sortable, exportable data table.

## 2. Scope

This specification describes the current frontend application behavior in `frontend/src/App.tsx` and related styling in `frontend/src/App.css`.

Out of scope for current implementation:
- Authentication and authorization.
- Multi-user collaboration.
- Persistent storage in frontend (state resets on reload).
- Backend API integration for live data sync from the frontend.

## 3. Technology Stack

- Frontend framework: React + TypeScript
- Build/dev tooling: Vite
- Charting: Recharts
- Runtime model: Single-page application, client-side calculation

## 4. Domain Model

### 4.1 Instruction (`Allocation`)

Common fields:
- `instructionType`: `automatic | manual`
- `instructionStartDate`
- `allocationMethod`
- `allocationPeriodMonths`

Automatic-only fields:
- `mainAccount`
- `instructionEndDate` (optional)
- `allocationMonths` (optional string list, e.g. `2;3;4;5;6;7;8`)

Manual-only fields:
- `dealNumber`
- `customerId`
- `allocationAmount`
- `allocationType` (required for manual rows)

### 4.2 Transaction

- `dealNumber`
- `customerId`
- `mainAccount`
- `transactionDate`
- `transactionAmount`

### 4.3 Allocation Line (computed)

Each computed line includes:
- Customer and deal identity
- Source instruction number and type
- Transaction amount
- Allocated amount for current period
- Allocation start/end dates
- Recognition category (CSV column `allocationType`; user-facing label “Recognition category”)

## 5. Input Specifications

## 5.1 Instructions CSV

Minimum required headers:
- `instructionType`
- `instructionStartDate`
- `allocationMethod`
- `allocationPeriodMonths`

Additional fields:
- Automatic: `mainAccount`, `instructionEndDate`, `allocationMonths`
- Manual: `dealNumber`, `customerId`, `allocationAmount`, `allocationType`

Parser behavior:
- Supports comma or semicolon delimiters.
- Supports quoted fields and escaped quotes.
- Normalizes header names (ignores spaces, `_`, `-`).
- Uses fallback positional mapping when headers are missing.
- Throws validation error if manual row has no `allocationType`.

## 5.2 Transactions CSV

Expected headers:
- `dealNumber`
- `customerId`
- `mainAccount`
- `transactionDate`
- `transactionAmount`

Parser behavior:
- Same delimiter and quote handling as instructions parser.
- Fallback positional mapping if headers are missing.

## 6. Allocation and Recognition Logic

## 6.1 Period Control

All calculations are scoped by selected period:
- `periodStart`
- `periodEnd`

Dates are normalized to `yyyy-mm-dd` for comparisons.

## 6.2 Instruction Eligibility

Eligibility is split by instruction type:

- Manual instructions are eligible only if their allocation window overlaps selected period:
  - start <= period end, and
  - end >= period start
  - where end = instruction start + allocation period months.

- Automatic instructions are pre-eligible for deal matching when:
  - instruction start <= period end.

After an automatic instruction is found pre-eligible, each matched deal is included only if the deal allocation window overlaps selected period:
- allocation start <= period end, and
- allocation end >= period start.

## 6.3 Manual Precedence Rule

Allocation generation runs in two passes:
1. Manual instructions
2. Automatic instructions

If a deal number is allocated by manual instruction, automatic instructions do not allocate that deal.

## 6.4 Automatic Matching Rule

A transaction matches an automatic instruction when all are true:
- `mainAccount` matches.
- Transaction date is within instruction start/end date range (`instructionEndDate` optional).
- Transaction month is included in `allocationMonths` (if provided).
  - Empty or missing `allocationMonths` means all months.

## 6.5 Allocation methods and formulas

### `allocationMethod` values

- **straight-line** — Recognized amount is proportional to **days** (see below).
- **SYD (accelerated)** — Monthly sum-of-the-years’-digits: `allocationPeriodMonths` = **n** buckets; weights **n, n−1, …, 1**; each bucket’s monetary share overlaps the reporting period with **day-level** proration. Last month ends on the same calendar date as straight-line (`start + n` months).
- **SYD (reverse)** — Same structure as accelerated with weights **1, 2, …, n**.

Matching is case-insensitive. The text **reverse** vs **accelerated** selects the variant; **SYD** alone defaults to accelerated. Unknown methods skip that instruction row.

### Straight-line

- Compute total allocation days across allocation window.
- Compute overlap days with selected reporting period.
- Recognized amount = `sourceAmount * overlapDays / totalDays`.

### Monthly SYD

- Denominator: `n(n+1)/2`.
- Bucket `m` (0-based month index) receives `sourceAmount * weight_m / denominator` where `weight_m` is `(n-m)` (accelerated) or `(m+1)` (reverse).
- For each bucket, overlap with `[periodStart, periodEnd]` is computed in days; that bucket’s contribution is scaled by `overlapDays / daysInBucket`.

Where `sourceAmount` is:
- Manual: `allocationAmount` from instruction.
- Automatic: `transactionAmount` from transaction row.

## 7. UI and Functional Requirements

## 7.1 Tabs

- `Upload`
- `Instructions`
- `Dashboard`
- `Data`

## 7.2 Upload Tab

- Upload instructions CSV.
- Upload transactions CSV.
- Show success counts and parse/validation errors.

## 7.3 Instructions Tab

- Displays instruction table with derived **recognition category** for automatic rows (everything after the first hyphen in `mainAccount`, e.g. `4000-SUBSCRIPTION-REVENUE` → `SUBSCRIPTION-REVENUE`).
- Shows active/inactive status indicator.
- Supports editing/removing automatic end date (with validation).

## 7.4 Dashboard Tab

Displays:
- KPI cards (net, income, expense, averages and counts).
- Income vs expense trend chart.
- Recognition mix by category donut (clickable filter by category).
- Most influential customers bar chart (ranked by absolute recognized amount).

Terminology:
- User-facing chart labels use "recognition/recognized".

## 7.5 Data Tab

Displays period-filtered detailed rows grouped by `deal + instruction`.

Columns:
- Deal no.
- Customer ID
- Allocation start date
- Allocation end date
- Transaction amount
- Allocated in period
- Previous allocation
- Remaining allocation
- Source (instruction #)

Features:
- Click-to-sort columns (asc/desc toggle).
- Export current sorted view to CSV.

## 8. Export Specification

Data tab export:
- Format: CSV
- File name pattern: `deals-in-period-<periodStart>-to-<periodEnd>.csv`
- Rows: exactly current sorted table rows
- Includes header row and escaped CSV values

## 9. Validation Rules

- Uploaded files must be CSV.
- Manual instruction requires `allocationType`.
- Automatic end date edit:
  - Required when saving edit.
  - Must be valid date.
  - Must be today or later.
  - Must be on/after instruction start date.

## 10. Non-Functional Characteristics

- Client-side only processing for current frontend flow.
- No persisted frontend state after page reload.
- Designed for immediate interactive analysis after upload.

## 11. Known Constraints and Current Limitations

- Business logic is currently centralized in one large component (`App.tsx`).
- Frontend does not currently call backend APIs.
- No local persistence for uploaded datasets.
- No automated role-based access or audit trail.

## 12. Future Enhancements (Recommended)

- Modularize allocation engine into separate service/module files.
- Persist uploaded datasets (local storage and/or backend).
- Connect frontend to backend instruction CRUD API.
- Add automated tests for parser and allocation edge cases.
- Add explicit month-format validation for `allocationMonths`.

