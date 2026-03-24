# Accounting Allocation App — Business Specification

## 1. Document purpose

This document describes **what the business needs** from the Accounting Allocation App: objectives, inputs, rules, and outputs. It is written for product owners, finance/accounting stakeholders, and implementers who need business context (not code-level detail).

For technical behavior and CSV mechanics, see `SPECIFICATION.md`.

---

## 2. Business objectives

- **Recognize revenue and expense over time** in line with instructions (e.g., straight-line over defined periods), not only when cash moves.
- **Combine two sources of truth:**
  - **Instructions** — rules that say *how* and *over what horizon* amounts should be recognized.
  - **Transactions** — facts that say *which deals and amounts* apply (especially for automatic matching).
- **Report by period** — users choose a reporting window (e.g., fiscal year, quarter) and see recognition **in that period** plus supporting detail.
- **Explain recognition by category** — group results by **recognition category** (see glossary) for dashboards and filters.
- **Avoid double-counting** — where manual rules apply to a deal, they take precedence over automatic rules for that deal.

---

## 3. Scope (business)

**In scope**

- Upload instructions and transactions from CSV.
- Compute **recognized amounts** for the selected period per deal and instruction.
- Dashboard KPIs, trend view, recognition mix (by category), and influential customers.
- Detailed **Data** tab with sort and CSV export.

**Out of scope (current product)**

- User login, roles, and audit trails (unless added later).
- Persistent storage after browser refresh (unless added later).
- Posting to a general ledger or ERP (export is file-based only).
- Tax, FX, and multi-entity consolidation (unless modeled in source data later).

---

## 4. Key business concepts

### 4.1 Recognition vs cash

The app focuses on **recognition** (when income or expense is reflected in results for a period), not on cash collection or payment timing alone. Positive and negative recognized amounts are interpreted as **income recognition** vs **expense recognition** for dashboard messaging.

### 4.2 Instructions (rules)

Instructions define **how** recognition is spread:

- **Automatic instructions** apply to deals matched from the **transactions** file using **main account** (and other filters such as dates and optional **allocation months** — calendar months when a transaction may be linked to that instruction).
- **Manual instructions** apply to specific **deal numbers** and amounts defined on the instruction row; they **override** automatic treatment for the same deal.

### 4.3 Recognition category

**Recognition category** is the label used to group and filter results (e.g., in charts).  

- For **automatic** instructions it is derived from **main account** naming (the part of the account after the first separator, e.g. a pattern like `4000-SUBSCRIPTION-REVENUE` → `SUBSCRIPTION-REVENUE`).
- For **manual** instructions it is taken from the instruction file column that holds the category value (aligned in samples with the same naming style as main-account–derived categories).

### 4.4 Deal numbering (business rules)

To keep **manual** deals distinct from **transaction** deals:

- **Manual** deal identifiers use a reserved range: **five digits starting with `9`** (`9XXXX`).
- **Transaction** deals must **not** use `9` as the first digit of the deal number.
- **Automatic** instructions do not carry a deal number on the instruction row; deals come from transactions.

These rules reduce accidental overlap between manually specified deals and automatically matched deals.

---

## 5. Business inputs

### 5.1 Instructions file

Describes each instruction’s type (automatic or manual), timing, method (e.g., straight-line), duration, and either main-account–based matching (automatic) or deal-specific data (manual).

### 5.2 Transactions file

Describes factual deals: deal, customer, main account, transaction date, and amount. Used to drive automatic matching and to enrich manual rows when a matching deal exists.

---

## 6. Business rules (summary)

### 6.1 Period

All recognition figures on the dashboard and in the Data tab are **for the user-selected period** (start date–end date inclusive).

### 6.2 Which instructions participate

- **Manual:** an instruction is considered only if its **allocation window** (start through start + period length) **overlaps** the selected reporting period.
- **Automatic:** instructions are first filtered by business rules (e.g., instruction start relative to period); each deal is included only if its **allocation window** for that deal **overlaps** the reporting period.

### 6.3 Straight-line recognition

For supported methods (straight-line), recognition in the period is proportional to the **overlap** between:

- the deal’s allocation window, and  
- the selected reporting period.

### 6.4 Precedence

If a deal is covered by a **manual** instruction, **automatic** instructions do not allocate that same deal.

### 6.5 Automatic — allocation months (optional)

If specified, only transactions whose **calendar month** is listed may be matched to that automatic instruction. If omitted, all months are allowed (within other date limits).

---

## 7. Business outputs

### 7.1 Dashboard

- **Net recognition** and split of **income** vs **expense** recognition in the period.
- **Averages** (e.g., per category, customer, deal) as shown in KPI cards.
- **Trend** — income vs expense over points within the period (end-of-month style progression).
- **Recognition mix by category** — share of recognized amounts by category (with filtering).
- **Most influential customers** — ranked by **absolute** recognized amount in the period (largest impact whether income or expense).

### 7.2 Data tab

Tabular detail per deal (and source instruction), including amounts recognized in the period, prior recognition, and remaining basis, with **sort** and **CSV export** of the current view.

---

## 8. Assumptions and limitations

- Uploaded files are assumed **correct and complete** for the intended run; validation focuses on format and key business rules (e.g., deal number patterns), not on full accounting policy compliance.
- **Recognition category** naming should stay **consistent** between manual entries and main-account patterns so reporting is coherent.
- Refreshing the browser **clears** uploaded data unless a future release adds persistence.

---

## 9. Glossary

| Term | Meaning |
|------|--------|
| **Instruction** | Rule row defining how to spread recognition (automatic or manual). |
| **Transaction** | Fact row for a deal: account, date, amount. |
| **Recognition** | Amount attributed to income or expense for a given period under the rules. |
| **Recognition category** | Label for grouping/filtering (from main account for automatic; from instruction for manual). |
| **Allocation window** | From allocation start through allocation end for a deal under an instruction. |
| **Reporting period** | User-selected start and end dates for dashboard and Data views. |

---

## 10. Related documents

- `SPECIFICATION.md` — technical specification (implementation-oriented).
