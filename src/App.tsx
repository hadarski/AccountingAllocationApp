import { useState, useMemo, useEffect } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from "recharts";
import "./App.css";
import instructionsBankingCsv from "./data/instructions-banking.csv?raw";
import transactionsBankingCsv from "./data/transactions-banking.csv?raw";

type Tab = "instructions" | "dashboard" | "check" | "data";

type InstructionType = "automatic" | "manual";

type Allocation = {
  instructionType: InstructionType;
  instructionStartDate: string;
  allocationMethod: string;
  allocationPeriodMonths: number | null;
  // Automatic-only
  mainAccount?: string;
  instructionEndDate?: string;
  allocationMonths?: string;
  // Manual-only
  dealNumber?: string;
  customerId?: string;
  allocationAmount?: number | null;
  allocationType?: string; // manual: from CSV; automatic: derived from mainAccount
};

/** Transactions table (fact): used to match and allocate per automatic instruction */
type Transaction = {
  dealNumber: string;
  customerId: string;
  mainAccount: string;
  transactionDate: string;
  transactionAmount: number;
};

type AllocationSchedule = "straight" | "syd-accelerated" | "syd-reverse";

type InstructionFormState = {
  instructionType: InstructionType;
  instructionStartDate: string;
  allocationMethod: string;
  allocationPeriodMonths: string;
  mainAccount: string;
  instructionEndDate: string;
  allocationMonths: string;
  dealNumber: string;
  customerId: string;
  allocationAmount: string;
  allocationType: string;
};

const EMPTY_INSTRUCTION_FORM: InstructionFormState = {
  instructionType: "automatic",
  instructionStartDate: "",
  allocationMethod: "straight-line",
  allocationPeriodMonths: "",
  mainAccount: "",
  instructionEndDate: "",
  allocationMonths: "",
  dealNumber: "",
  customerId: "",
  allocationAmount: "",
  allocationType: "",
};

function validateInstructionForm(
  form: InstructionFormState
): { ok: true; allocation: Allocation } | { ok: false; error: string } {
  const instructionStartDate = form.instructionStartDate.trim();
  const allocationMethod = form.allocationMethod.trim();
  const periodRaw = form.allocationPeriodMonths.trim();

  if (!instructionStartDate) {
    return { ok: false, error: "Start date is required." };
  }
  if (!allocationMethod) {
    return { ok: false, error: "Allocation method is required." };
  }
  if (!parseAllocationMethod(allocationMethod)) {
    return {
      ok: false,
      error: "Allocation method must be straight-line, SYD (accelerated), or SYD (reverse).",
    };
  }
  if (!periodRaw) {
    return { ok: false, error: "Allocation period (months) is required." };
  }
  const allocationPeriodMonths = Number(periodRaw);
  if (!Number.isInteger(allocationPeriodMonths) || allocationPeriodMonths <= 0) {
    return {
      ok: false,
      error: "Allocation period must be a positive whole number of months.",
    };
  }

  if (form.instructionType === "automatic") {
    const mainAccount = form.mainAccount.trim();
    if (!mainAccount) {
      return { ok: false, error: "Main account is required for automatic instructions." };
    }
    const instructionEndDate = form.instructionEndDate.trim();
    if (instructionEndDate) {
      const start = toYyyyMmDd(instructionStartDate);
      const end = toYyyyMmDd(instructionEndDate);
      if (!end) {
        return { ok: false, error: "Invalid end date format." };
      }
      if (start && end < start) {
        return { ok: false, error: "End date must be on or after start date." };
      }
    }
    return {
      ok: true,
      allocation: {
        instructionType: "automatic",
        instructionStartDate,
        allocationMethod,
        allocationPeriodMonths,
        mainAccount,
        instructionEndDate: instructionEndDate || undefined,
        allocationMonths: form.allocationMonths.trim() || undefined,
      },
    };
  }

  const dealNumber = form.dealNumber.trim();
  if (!/^9\d{4}$/.test(dealNumber)) {
    return {
      ok: false,
      error: "Manual deal number must be exactly 5 digits and start with 9 (format 9XXXX).",
    };
  }
  const allocationType = form.allocationType.trim();
  if (!allocationType) {
    return {
      ok: false,
      error: "Recognition category (allocationType) is required for manual instructions.",
    };
  }
  const amountRaw = form.allocationAmount.trim();
  if (!amountRaw) {
    return { ok: false, error: "Allocation amount is required for manual instructions." };
  }
  const allocationAmount = Number(amountRaw);
  if (isNaN(allocationAmount)) {
    return { ok: false, error: "Allocation amount must be a number." };
  }

  return {
    ok: true,
    allocation: {
      instructionType: "manual",
      instructionStartDate,
      allocationMethod,
      allocationPeriodMonths,
      dealNumber,
      customerId: form.customerId.trim() || undefined,
      allocationAmount,
      allocationType,
    },
  };
}

type AllocationLine = {
  customerId: string;
  dealNumber: string;
  mainAccount: string;
  sourceType: InstructionType;
  instructionNumber: number;
  allocatedAmount: number;
  transactionAmount: number;
  dealDate: string; // Allocation start: automatic = transaction date, manual = instructionStartDate
  allocationEndDate: string; // Start + allocationPeriodMonths
  allocationType: string; // automatic: from mainAccount; manual: from instruction
  allocationSchedule: AllocationSchedule;
  /** Number of monthly SYD buckets or straight-line months window */
  allocationPeriodMonths: number;
};

/** Format date string for display as dd/mm/yyyy (e.g. 2025-01-15 → 15/01/2025) */
function formatDateDdMmYyyy(dateStr: string): string {
  if (!dateStr || !dateStr.trim()) return "";
  const s = dateStr.trim();
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
  }
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slashMatch) return s;
  return s;
}

/** Normalize date string to yyyy-mm-dd for comparison and day math */
function toYyyyMmDd(dateStr: string): string {
  if (!dateStr || !dateStr.trim()) return "";
  const s = dateStr.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) return s;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slash) {
    const [, d, m, y] = slash;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return s;
}

function PeriodDateField({
  label,
  valueIso,
  onCommit,
}: {
  label: string;
  valueIso: string;
  onCommit: (iso: string) => void;
}) {
  return (
    <label>
      <span className="form-label">{label}</span>
      <input
        type="date"
        value={valueIso}
        onChange={(e) => onCommit(e.target.value)}
      />
    </label>
  );
}

/** First day of month from YYYY-MM (month input value). */
function yyyyMmToFirstDay(yyyyMm: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(yyyyMm.trim());
  if (!m) return null;
  const month = parseInt(m[2], 10);
  if (month < 1 || month > 12) return null;
  return `${m[1]}-${m[2]}-01`;
}

/** Last day of month from YYYY-MM (month input value). */
function yyyyMmToLastDay(yyyyMm: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(yyyyMm.trim());
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(y, month, 0).getDate();
  return `${y}-${m[2]}-${String(lastDay).padStart(2, "0")}`;
}

/** Display YYYY-MM as MM/YYYY */
function formatYyyyMmAsMmYyyy(yyyyMm: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(yyyyMm.trim());
  if (!m) return yyyyMm;
  return `${m[2]}/${m[1]}`;
}

/** Whether a transaction/allocation start date falls in [fromDate, toDate] (inclusive). */
function transactionStartDateInRange(
  dateStr: string,
  fromDate: string | null,
  toDate: string | null
): boolean {
  if (!fromDate && !toDate) return true;
  const d = toYyyyMmDd(dateStr);
  if (!d) return false;
  if (fromDate && d < fromDate) return false;
  if (toDate && d > toDate) return false;
  return true;
}

function MonthYearFilterField({
  label,
  valueYyyyMm,
  onCommit,
}: {
  label: string;
  valueYyyyMm: string;
  onCommit: (yyyyMm: string) => void;
}) {
  return (
    <label>
      <span className="form-label">{label}</span>
      <input
        type="month"
        value={valueYyyyMm}
        onChange={(e) => onCommit(e.target.value)}
      />
    </label>
  );
}

function DashboardDataFilters({
  periodStartNorm,
  periodEndNorm,
  onPeriodStartChange,
  onPeriodEndChange,
  txnStartFilterFrom,
  txnStartFilterTo,
  onTxnStartFilterFromChange,
  onTxnStartFilterToChange,
  txnStartFilterInvalid,
}: {
  periodStartNorm: string;
  periodEndNorm: string;
  onPeriodStartChange: (iso: string) => void;
  onPeriodEndChange: (iso: string) => void;
  txnStartFilterFrom: string;
  txnStartFilterTo: string;
  onTxnStartFilterFromChange: (yyyyMm: string) => void;
  onTxnStartFilterToChange: (yyyyMm: string) => void;
  txnStartFilterInvalid: boolean;
}) {
  return (
    <div className="check-allocation-form">
      <div className="form-row">
        <PeriodDateField
          label="Period start"
          valueIso={periodStartNorm}
          onCommit={onPeriodStartChange}
        />
        <PeriodDateField
          label="Period end"
          valueIso={periodEndNorm}
          onCommit={onPeriodEndChange}
        />
      </div>
      <div className="form-row">
        <MonthYearFilterField
          label="From transaction start date (optional, MM/YYYY)"
          valueYyyyMm={txnStartFilterFrom}
          onCommit={onTxnStartFilterFromChange}
        />
        <MonthYearFilterField
          label="To transaction start date (optional, MM/YYYY)"
          valueYyyyMm={txnStartFilterTo}
          onCommit={onTxnStartFilterToChange}
        />
      </div>
      <p className="muted filter-hint">
        Optional: include only transactions whose allocation start date (transaction
        date) falls in the selected month range. For example, 03/2025 to 06/2026
        includes start dates from 01/03/2025 through 30/06/2026. Leave empty to
        include all.
      </p>
      {txnStartFilterInvalid && (
        <p className="filter-warning">
          &quot;From transaction start date&quot; must be on or before &quot;to
          transaction start date&quot;.
        </p>
      )}
    </div>
  );
}

/** Days between two yyyy-mm-dd dates (inclusive) */
function daysInclusive(start: string, end: string): number {
  const a = new Date(start);
  const b = new Date(end);
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
  const ms = b.getTime() - a.getTime();
  return Math.max(0, Math.floor(ms / 86400000) + 1);
}

/** Overlap [a1,a2] and [b1,b2]; return [start, end] or null */
function overlapDates(
  a1: string,
  a2: string,
  b1: string,
  b2: string
): [string, string] | null {
  const start = a1 > b1 ? a1 : b1;
  const end = a2 < b2 ? a2 : b2;
  if (start > end) return null;
  return [start, end];
}

/** End-of-month dates (yyyy-mm-dd) within [periodStart, periodEnd] */
function getEndOfMonthDatesInRange(
  periodStart: string,
  periodEnd: string
): string[] {
  const result: string[] = [];
  const [sy, sm] = periodStart.split("-").map(Number);
  const [ey, em] = periodEnd.split("-").map(Number);
  let y = sy;
  let m = sm;
  while (y < ey || (y === ey && m <= em)) {
    const lastDay = new Date(y, m, 0);
    const d = lastDay.getDate();
    const month = lastDay.getMonth() + 1;
    const year = lastDay.getFullYear();
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (dateStr >= periodStart && dateStr <= periodEnd) {
      result.push(dateStr);
    }
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return result;
}

/** Split a CSV line by delimiter, respecting double-quoted fields (delimiter inside quotes does not split) */
function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && c === delimiter) {
      result.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  result.push(current);
  return result;
}

/** Add N months to a yyyy-mm-dd date, return yyyy-mm-dd */
function addMonths(dateStr: string, months: number): string {
  const d = new Date(dateStr + "T12:00:00");
  if (isNaN(d.getTime())) return dateStr;
  d.setMonth(d.getMonth() + months);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Parse allocationMethod from CSV: straight-line, or SYD (accelerated | reverse). Monthly SYD uses allocationPeriodMonths as n. */
function parseAllocationMethod(method: string): AllocationSchedule | null {
  const m = method.toLowerCase().trim();
  if (m.includes("straight")) return "straight";
  if (m.includes("syd")) {
    if (m.includes("reverse")) return "syd-reverse";
    if (m.includes("accelerated")) return "syd-accelerated";
    return "syd-accelerated";
  }
  return null;
}

/**
 * SYD on a monthly basis: n months from windowStart, each month bucket gets a share of totalAmount.
 * Overlap with [periodStart, periodEnd] prorates by days within each bucket (same as straight-line period slicing).
 */
function allocatedInPeriodSydMonthly(
  totalAmount: number,
  windowStart: string,
  nMonths: number,
  periodStart: string,
  periodEnd: string,
  variant: "accelerated" | "reverse"
): number {
  if (nMonths <= 0 || !windowStart) return 0;
  const sumDigits = (nMonths * (nMonths + 1)) / 2;
  if (sumDigits <= 0) return 0;
  let sum = 0;
  const windowEnd = addMonths(windowStart, nMonths);
  for (let m = 0; m < nMonths; m++) {
    const weight = variant === "accelerated" ? nMonths - m : m + 1;
    const monthAmount = (totalAmount * weight) / sumDigits;
    const bucketStart = addMonths(windowStart, m);
    const bucketEnd =
      m === nMonths - 1
        ? windowEnd
        : dateMinusOneDay(addMonths(windowStart, m + 1));
    const daysInBucket = daysInclusive(bucketStart, bucketEnd);
    if (daysInBucket <= 0) continue;
    const ov = overlapDates(periodStart, periodEnd, bucketStart, bucketEnd);
    if (!ov) continue;
    const overlapDays = daysInclusive(ov[0], ov[1]);
    sum += (monthAmount * overlapDays) / daysInBucket;
  }
  return sum;
}

/** Derive allocation type from mainAccount for automatic instructions: everything after the first hyphen (e.g. 4000-SUBSCRIPTION-REVENUE → SUBSCRIPTION-REVENUE). */
function allocationTypeFromMainAccount(mainAccount: string | undefined): string {
  const s = (mainAccount ?? "").trim();
  if (!s) return "";
  const firstHyphen = s.indexOf("-");
  if (firstHyphen === -1) return s.toUpperCase();
  return s.slice(firstHyphen + 1).trim().toUpperCase();
}

/** Stable distinct color per recognition category (donut segments). Avoids repeating the same fill for different categories. */
function recognitionCategoryColor(category: string, index: number): string {
  const s = category || "(no category)";
  let hash = 2166136261;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const h = hash + index * 41;
  const hue = ((h % 360) + 360) % 360;
  const sat = 58 + (Math.abs(hash) % 18);
  const light = 48 + (Math.abs(hash >> 8) % 14);
  return `hsla(${hue}, ${sat}%, ${light}%, 0.92)`;
}

/** One day before a yyyy-mm-dd date */
function dateMinusOneDay(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  if (isNaN(d.getTime())) return dateStr;
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Month (1–12) from a date string (any format normalized to yyyy-mm-dd). */
function getMonthFromDate(dateStr: string): number {
  const norm = toYyyyMmDd(dateStr);
  if (!norm || norm.length < 7) return 0;
  return parseInt(norm.slice(5, 7), 10) || 0;
}

/** Parse allocationMonths string (e.g. "1;2;3" or "2;3;4;5;6;7;8") into set of months 1–12. Returns null if missing/empty (meaning all months). */
function parseAllocationMonths(allocationMonths: string | undefined): Set<number> | null {
  const raw = (allocationMonths ?? "").trim();
  if (!raw) return null;
  const parts = raw.split(/[;,]/).map((s) => parseInt(s.trim(), 10));
  const set = new Set<number>();
  for (const n of parts) {
    if (n >= 1 && n <= 12) set.add(n);
  }
  return set.size === 0 ? null : set;
}

/** Today's date as yyyy-mm-dd (local timezone) */
function todayYyyyMmDd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Whether an instruction is currently active for display (green/red dot).
 * Automatic: if end date exists, active when today is between start and end; else always active.
 * Manual: active when today is between start and (start + allocation period months). */
function isInstructionActive(inst: Allocation): boolean {
  const today = todayYyyyMmDd();
  const start = toYyyyMmDd(inst.instructionStartDate);
  if (!start) return false;

  if (inst.instructionType === "automatic") {
    const endRaw = (inst.instructionEndDate ?? "").trim();
    if (!endRaw) return true;
    const end = toYyyyMmDd(inst.instructionEndDate!);
    if (!end) return true;
    return today >= start && today <= end;
  }

  // manual: today between start and (start + allocation period)
  const months = inst.allocationPeriodMonths ?? 0;
  const end = addMonths(start, months);
  return today >= start && today <= end;
}

function App() {
  const [activeTab, setActiveTab] = useState<Tab>("instructions");
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);
  const [periodStart, setPeriodStart] = useState<string>("2026-01-01");
  const [periodEnd, setPeriodEnd] = useState<string>("2026-12-31");
  /** Optional allocation start month filter (YYYY-MM from month input), empty = no bound */
  const [allocStartFilterFrom, setAllocStartFilterFrom] = useState<string>("");
  const [allocStartFilterTo, setAllocStartFilterTo] = useState<string>("");
  const [selectedAllocationTypes, setSelectedAllocationTypes] = useState<
    string[]
  >([]);
  const [dataTabSortBy, setDataTabSortBy] = useState<string>("dealNumber");
  const [dataTabSortDir, setDataTabSortDir] = useState<"asc" | "desc">("asc");
  /** When editing end date: { index: allocation row index, value: yyyy-mm-dd } */
  const [editingEndDate, setEditingEndDate] = useState<{
    index: number;
    value: string;
  } | null>(null);
  const [endDateEditError, setEndDateEditError] = useState<string | null>(null);
  const [instructionForm, setInstructionForm] = useState<InstructionFormState>(
    EMPTY_INSTRUCTION_FORM
  );
  const [instructionFormError, setInstructionFormError] = useState<string | null>(
    null
  );
  const [instructionFormSuccess, setInstructionFormSuccess] = useState<
    string | null
  >(null);
  const [sampleDataNote, setSampleDataNote] = useState<string | null>(null);
  const [showAllocationMonthsInfo, setShowAllocationMonthsInfo] =
    useState(false);

  const updateInstructionForm = <K extends keyof InstructionFormState>(
    key: K,
    value: InstructionFormState[K]
  ) => {
    setInstructionForm((prev) => ({ ...prev, [key]: value }));
    setInstructionFormError(null);
    setInstructionFormSuccess(null);
  };

  const handleAddInstruction = (event: FormEvent) => {
    event.preventDefault();
    const result = validateInstructionForm(instructionForm);
    if (!result.ok) {
      setInstructionFormError(result.error);
      setInstructionFormSuccess(null);
      return;
    }
    setAllocations((prev) => [...prev, result.allocation]);
    setInstructionForm(EMPTY_INSTRUCTION_FORM);
    setInstructionFormError(null);
    setInstructionFormSuccess("Instruction added.");
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setError(null);

    const isCsv =
      file.type === "text/csv" ||
      file.name.toLowerCase().endsWith(".csv") ||
      file.type === "application/vnd.ms-excel";

    if (!isCsv) {
      setError("Please upload a CSV file (Excel export as CSV is fine).");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = reader.result?.toString() ?? "";
        const parsed = parseCsv(text);
        setAllocations(parsed);
        setEditingEndDate(null);
        setEndDateEditError(null);
      } catch (e) {
        console.error(e);
        if (e instanceof Error) {
          setError(e.message);
        } else {
          setError("Could not parse the file. Please check the format.");
        }
      }
    };
    reader.onerror = () => {
      setError("Failed to read the file.");
    };

    reader.readAsText(file);
  };

  const todayStr = todayYyyyMmDd();

  const startEditEndDate = (index: number) => {
    const row = allocations[index];
    if (!row || row.instructionType !== "automatic") return;
    const current = toYyyyMmDd(row.instructionEndDate ?? "") || "";
    setEditingEndDate({ index, value: current });
    setEndDateEditError(null);
  };

  const cancelEditEndDate = () => {
    setEditingEndDate(null);
    setEndDateEditError(null);
  };

  const saveEndDate = (index: number) => {
    const editing = editingEndDate;
    if (!editing || editing.index !== index) return;
    const value = (editing.value ?? "").trim();
    const row = allocations[index];
    if (!row || row.instructionType !== "automatic") {
      cancelEditEndDate();
      return;
    }
    if (!value) {
      setEndDateEditError("End date is required.");
      return;
    }
    const normalized = toYyyyMmDd(value);
    if (!normalized) {
      setEndDateEditError("Invalid date format.");
      return;
    }
    if (normalized < todayStr) {
      setEndDateEditError("End date must be today or later.");
      return;
    }
    const start = toYyyyMmDd(row.instructionStartDate);
    if (start && normalized < start) {
      setEndDateEditError("End date must be on or after start date.");
      return;
    }
    setAllocations((prev) =>
      prev.map((a, i) =>
        i === index ? { ...a, instructionEndDate: normalized } : a
      )
    );
    setEditingEndDate(null);
    setEndDateEditError(null);
  };

  const removeEndDate = (index: number) => {
    const row = allocations[index];
    if (!row || row.instructionType !== "automatic") return;
    const currentEnd = toYyyyMmDd(row.instructionEndDate ?? "");
    if (!currentEnd || currentEnd < todayStr) return; // only allow remove when end date >= today
    setAllocations((prev) =>
      prev.map((a, i) =>
        i === index ? { ...a, instructionEndDate: undefined } : a
      )
    );
    setEditingEndDate(null);
    setEndDateEditError(null);
  };

  const parseCsv = (csvText: string): Allocation[] => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length < 2) {
      throw new Error("CSV must have a header and at least one row.");
    }

    const firstLine = lines[0];
    const commaCount = (firstLine.match(/,/g) || []).length;
    const semicolonCount = (firstLine.match(/;/g) || []).length;
    const delimiter = semicolonCount > commaCount ? ";" : ",";

    const rawHeader = splitCsvLine(firstLine, delimiter);
    const header = rawHeader.map((h, index) => {
      const trimmed = h.trim().toLowerCase();
      const withoutBom = index === 0 ? trimmed.replace(/^\uFEFF/, "") : trimmed;
      // normalise: remove spaces, underscores, and hyphens
      return withoutBom.replace(/[\s_-]/g, "");
    });

    let instructionTypeIndex = header.indexOf("instructiontype");
    let instructionStartDateIndex = header.indexOf("instructionstartdate");
    let allocationMethodIndex = header.indexOf("allocationmethod");
    let allocationPeriodMonthsIndex = header.indexOf("allocationperiodmonths");
    if (allocationPeriodMonthsIndex === -1)
      allocationPeriodMonthsIndex = header.indexOf("allocationfrequency");

    let mainAccountIndex = header.indexOf("mainaccount");
    let instructionEndDateIndex = header.indexOf("instructionenddate");
    let allocationMonthsIndex = header.indexOf("allocationmonths");

    let dealNumberIndex = header.indexOf("dealnumber");
    let customerIdIndex = header.indexOf("customerid");
    let allocationAmountIndex = header.indexOf("allocationamount");
    let allocationTypeIndex = header.indexOf("allocationtype");

    // Fallback: if names not detected for required fields, assume fixed column order:
    // instructionType, instructionStartDate, allocationMethod, allocationPeriodMonths, mainAccount, instructionEndDate, allocationMonths, dealNumber, customerId, allocationAmount
    if (instructionTypeIndex === -1 && header.length >= 1) {
      instructionTypeIndex = 0;
    }
    if (instructionStartDateIndex === -1 && header.length >= 2) {
      instructionStartDateIndex = 1;
    }
    if (allocationMethodIndex === -1 && header.length >= 3) {
      allocationMethodIndex = 2;
    }
    if (allocationPeriodMonthsIndex === -1 && header.length >= 4) {
      allocationPeriodMonthsIndex = 3;
    }
    if (mainAccountIndex === -1 && header.length >= 5) {
      mainAccountIndex = 4;
    }
    if (instructionEndDateIndex === -1 && header.length >= 6) {
      instructionEndDateIndex = 5;
    }
    if (allocationMonthsIndex === -1 && header.length >= 7) {
      allocationMonthsIndex = 6;
    }
    if (dealNumberIndex === -1 && header.length >= 8) {
      dealNumberIndex = 7;
    }
    if (customerIdIndex === -1 && header.length >= 9) {
      customerIdIndex = 8;
    }
    if (allocationAmountIndex === -1 && header.length >= 10) {
      allocationAmountIndex = 9;
    }
    if (allocationTypeIndex === -1 && header.length >= 11) {
      allocationTypeIndex = 10;
    }

    if (
      instructionTypeIndex === -1 ||
      instructionStartDateIndex === -1 ||
      allocationMethodIndex === -1 ||
      allocationPeriodMonthsIndex === -1
    ) {
      throw new Error(
        "Header must include at least: instructionType, instructionStartDate, allocationMethod, allocationPeriodMonths"
      );
    }

    const rows: Allocation[] = [];

    const cleanCell = (value: string): string => {
      const trimmed = value.trim();
      const withoutBom = trimmed.replace(/^\uFEFF/, "");
      if (
        (withoutBom.startsWith('"') && withoutBom.endsWith('"')) ||
        (withoutBom.startsWith("'") && withoutBom.endsWith("'"))
      ) {
        return withoutBom.slice(1, -1);
      }
      return withoutBom;
    };

    for (let i = 1; i < lines.length; i++) {
      const parts = splitCsvLine(lines[i], delimiter).map((p) => cleanCell(p));
      if (parts.length === 1 && parts[0] === "") continue;

      const rawType = (parts[instructionTypeIndex] ?? "").toLowerCase();
      const instructionType: InstructionType =
        rawType === "automatic" || rawType === "manual" ? rawType : "manual";

      const instructionStartDate = parts[instructionStartDateIndex] ?? "";
      const allocationMethod = parts[allocationMethodIndex] ?? "";

      const rawPeriod = parts[allocationPeriodMonthsIndex] ?? "";
      const allocationPeriodMonthsNumber = Number(rawPeriod);
      const allocationPeriodMonths = isNaN(allocationPeriodMonthsNumber)
        ? null
        : allocationPeriodMonthsNumber;

      const mainAccount =
        mainAccountIndex !== -1 ? parts[mainAccountIndex] ?? "" : undefined;
      const instructionEndDate =
        instructionEndDateIndex !== -1
          ? parts[instructionEndDateIndex] ?? ""
          : undefined;
      const allocationMonths =
        allocationMonthsIndex !== -1
          ? parts[allocationMonthsIndex] ?? ""
          : undefined;

      const dealNumber =
        dealNumberIndex !== -1 ? parts[dealNumberIndex] ?? "" : undefined;
      const customerId =
        customerIdIndex !== -1 ? parts[customerIdIndex] ?? "" : undefined;

      const rawAllocationAmount =
        allocationAmountIndex !== -1 ? parts[allocationAmountIndex] ?? "" : "";
      const allocationAmountNumber = Number(rawAllocationAmount);
      const allocationAmount = isNaN(allocationAmountNumber)
        ? null
        : allocationAmountNumber;

      let allocationType =
        allocationTypeIndex !== -1 ? parts[allocationTypeIndex] ?? "" : undefined;
      let allocationTypeTrimmed = allocationType?.trim() || "";
      // If manual and allocationType is empty, use last non-empty cell only if it looks like a type (not a number)
      if (
        instructionType === "manual" &&
        !allocationTypeTrimmed &&
        parts.length > 0
      ) {
        const lastNonEmpty = parts
          .slice()
          .reverse()
          .find((p) => (p ?? "").trim() !== "");
        const candidate = lastNonEmpty?.trim() ?? "";
        const looksLikeNumber = /^\d+([.,]\d+)?$/.test(candidate);
        if (candidate && !looksLikeNumber) allocationTypeTrimmed = candidate;
      }
      if (instructionType === "manual" && !allocationTypeTrimmed) {
        const colCount = parts.length;
        const allocationTypeCol = allocationTypeIndex >= 0 ? allocationTypeIndex + 1 : null;
        const hint =
          allocationTypeCol != null
            ? ` Column ${allocationTypeCol} (allocationType) is empty; row has ${colCount} column(s). Expected 11 columns with allocationType last.`
            : ` Row has ${colCount} column(s). Add an 'allocationType' header and a value (e.g. REVENUE, SERVICE) for each manual row.`;
        throw new Error(
          `CSV line ${i + 1}: Manual instructions must include allocationType (e.g. REVENUE, SERVICE).${hint} If a cell contains commas or semicolons, wrap it in double quotes.`
        );
      }

      const csvLineNo = i + 1; // 1-based line number in file (line 1 = header)
      if (instructionType === "manual") {
        const deal = (dealNumber ?? "").trim();
        // Manual deal numbers must be in reserved namespace 9XXXX (exactly 5 digits).
        if (!/^9\d{4}$/.test(deal)) {
          throw new Error(
            `CSV line ${csvLineNo}: Manual dealNumber must be exactly 5 digits and start with 9 (format 9XXXX). Parsed dealNumber: "${deal || "(empty)"}". Wrong column, merged cell, or extra comma in this row? Expected header dealNumber column (or fixed column H).`
          );
        }
      }

      if (instructionType === "automatic") {
        const deal = (dealNumber ?? "").trim();
        if (deal) {
          throw new Error(
            `CSV line ${csvLineNo}: Automatic instructions must not include dealNumber. Leave dealNumber empty for automatic rows.`
          );
        }
      }

      if (!instructionStartDate && !allocationMethod) continue;

      rows.push({
        instructionType,
        instructionStartDate,
        allocationMethod,
        allocationPeriodMonths,
        mainAccount,
        instructionEndDate,
        allocationMonths,
        dealNumber,
        customerId,
        allocationAmount,
        allocationType: allocationTypeTrimmed || undefined,
      });
    }

    return rows;
  };

  const handleTransactionsFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setTransactionsError(null);
    const isCsv =
      file.type === "text/csv" ||
      file.name.toLowerCase().endsWith(".csv") ||
      file.type === "application/vnd.ms-excel";
    if (!isCsv) {
      setTransactionsError("Please upload a CSV file.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = reader.result?.toString() ?? "";
        setTransactions(parseTransactionsCsv(text));
      } catch (e) {
        if (e instanceof Error) {
          setTransactionsError(e.message);
        } else {
          setTransactionsError("Could not parse the transactions file.");
        }
      }
    };
    reader.onerror = () => setTransactionsError("Failed to read the file.");
    reader.readAsText(file);
  };

  function parseTransactionsCsv(csvText: string): Transaction[] {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) {
      throw new Error("CSV must have a header and at least one row.");
    }
    const firstLine = lines[0];
    const commaCount = (firstLine.match(/,/g) || []).length;
    const semicolonCount = (firstLine.match(/;/g) || []).length;
    const delimiter = semicolonCount > commaCount ? ";" : ",";
    const rawHeader = splitCsvLine(firstLine, delimiter);
    const header = rawHeader.map((h, i) => {
      const t = h.trim().toLowerCase().replace(/^\uFEFF/, "").replace(/[\s_-]/g, "");
      return i === 0 ? t.replace(/^\uFEFF/, "") : t;
    });
    let dealNumberIndex = header.indexOf("dealnumber");
    let customerIdIndex = header.indexOf("customerid");
    let mainAccountIndex = header.indexOf("mainaccount");
    let transactionDateIndex = header.indexOf("transactiondate");
    let transactionAmountIndex = header.indexOf("transactionamount");
    if (dealNumberIndex === -1 && header.length >= 1) dealNumberIndex = 0;
    if (customerIdIndex === -1 && header.length >= 2) customerIdIndex = 1;
    if (mainAccountIndex === -1 && header.length >= 3) mainAccountIndex = 2;
    if (transactionDateIndex === -1 && header.length >= 4) transactionDateIndex = 3;
    if (transactionAmountIndex === -1 && header.length >= 5) transactionAmountIndex = 4;
    const clean = (v: string) => {
      const s = v.trim().replace(/^\uFEFF/, "");
      if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
      return s;
    };
    const rows: Transaction[] = [];
    for (let i = 1; i < lines.length; i++) {
      const parts = splitCsvLine(lines[i], delimiter).map((p) => clean(p.trim()));
      const dealNumber = parts[dealNumberIndex] ?? "";
      const customerId = parts[customerIdIndex] ?? "";
      const mainAccount = parts[mainAccountIndex] ?? "";
      const transactionDate = parts[transactionDateIndex] ?? "";
      const transactionAmount = Number(parts[transactionAmountIndex] ?? 0);
      if (!dealNumber && !customerId) continue;
      rows.push({
        dealNumber,
        customerId,
        mainAccount,
        transactionDate,
        transactionAmount: isNaN(transactionAmount) ? 0 : transactionAmount,
      });
    }
    return rows;
  }

  useEffect(() => {
    try {
      const parsedInstructions = parseCsv(instructionsBankingCsv);
      const parsedTransactions = parseTransactionsCsv(transactionsBankingCsv);
      setAllocations(parsedInstructions);
      setTransactions(parsedTransactions);
      setError(null);
      setTransactionsError(null);
      setEditingEndDate(null);
      setEndDateEditError(null);
      setSampleDataNote(
        `Banking sample loaded: ${parsedInstructions.length} instructions, ${parsedTransactions.length} transactions (Maintenance, Transfer, Withdrawal, FX, Credit card).`
      );
    } catch (e) {
      console.error("Failed to load banking sample CSV", e);
      if (e instanceof Error) {
        setError(`Could not load banking sample: ${e.message}`);
      } else {
        setError("Could not load banking sample data.");
      }
    }
  }, []);

  const periodStartNorm = toYyyyMmDd(periodStart) || periodStart;
  const periodEndNorm = toYyyyMmDd(periodEnd) || periodEnd;

  const txnStartFilterFromDate = allocStartFilterFrom.trim()
    ? yyyyMmToFirstDay(allocStartFilterFrom)
    : null;
  const txnStartFilterToDate = allocStartFilterTo.trim()
    ? yyyyMmToLastDay(allocStartFilterTo)
    : null;
  const txnStartFilterInvalid =
    txnStartFilterFromDate !== null &&
    txnStartFilterToDate !== null &&
    txnStartFilterFromDate > txnStartFilterToDate;

  const passesTransactionStartDateFilter = (dateStr: string): boolean =>
    !txnStartFilterInvalid &&
    transactionStartDateInRange(
      dateStr,
      txnStartFilterFromDate,
      txnStartFilterToDate
    );

  /** Transactions whose date falls in [periodStart, periodEnd] (dates normalized) */
  const transactionsInPeriod = transactions.filter((t) => {
    const d = toYyyyMmDd(t.transactionDate);
    if (!d) return false;
    return d >= periodStartNorm && d <= periodEndNorm;
  });

  /** Manual instruction is eligible only when its allocation window overlaps selected period. */
  const manualInstructionEligibleInPeriod = (inst: Allocation) => {
    const start = toYyyyMmDd(inst.instructionStartDate);
    if (!start) return false;
    const end = addMonths(start, inst.allocationPeriodMonths ?? 1);
    if (!end) return false;
    return start <= periodEndNorm && end >= periodStartNorm;
  };

  /** Automatic instruction pre-eligibility: instruction must have started by period end. */
  const automaticInstructionEligibleForSearch = (inst: Allocation) => {
    const start = toYyyyMmDd(inst.instructionStartDate);
    if (!start) return false;
    return start <= periodEndNorm;
  };

  /** For an automatic instruction, all transactions whose date is within instruction range and whose month is in allocationMonths (from full transactions list).
   * instructionEndDate is optional. allocationMonths (e.g. "2;3;4;5;6;7;8") restricts which calendar months' transactions are allocated by this instruction; empty = all months. */
  const getTransactionsForInstruction = (instruction: Allocation) => {
    if (instruction.instructionType !== "automatic") return [];
    const start = toYyyyMmDd(instruction.instructionStartDate);
    const endRaw = (instruction.instructionEndDate ?? "").trim();
    const end = endRaw ? toYyyyMmDd(endRaw) : "9999-12-31";
    const mainAccount = (instruction.mainAccount ?? "").trim();
    const allowedMonths = parseAllocationMonths(instruction.allocationMonths);
    return transactions.filter((t) => {
      const td = toYyyyMmDd(t.transactionDate);
      if (!td) return false;
      if (mainAccount && (t.mainAccount ?? "").trim() !== mainAccount) return false;
      if (td < start || td > end) return false;
      if (allowedMonths !== null) {
        const month = getMonthFromDate(t.transactionDate);
        if (!allowedMonths.has(month)) return false;
      }
      if (!passesTransactionStartDateFilter(t.transactionDate)) return false;
      return true;
    });
  };

  // Allocation lines: only instructions that have begun in the period;
  // allocated amount = proportion of allocation period that falls inside selected period (straight-line or monthly SYD).
  // Each deal number can be allocated by one instruction only; manual instructions take precedence.
  const allocationLines: AllocationLine[] = [];
  const dealsAllocatedByManual = new Set<string>();

  // First pass: manual instructions (they take precedence)
  allocations.forEach((inst, index) => {
    if (inst.instructionType !== "manual") return;
    const instructionNumber = index + 1;
    const schedule = parseAllocationMethod(inst.allocationMethod);
    if (!schedule) return;
    if (!manualInstructionEligibleInPeriod(inst)) return;
    if (inst.allocationAmount == null) return;
    if (!passesTransactionStartDateFilter(inst.instructionStartDate)) return;

    const months = inst.allocationPeriodMonths ?? 1;
    const instStart = toYyyyMmDd(inst.instructionStartDate);
    const instEnd = addMonths(instStart, months);
    let allocated: number;
    if (schedule === "straight") {
      const totalAllocDays = daysInclusive(instStart, instEnd);
      const ov = overlapDates(periodStartNorm, periodEndNorm, instStart, instEnd);
      const overlapDays = ov ? daysInclusive(ov[0], ov[1]) : 0;
      allocated =
        totalAllocDays > 0
          ? (inst.allocationAmount * overlapDays) / totalAllocDays
          : 0;
    } else {
      const variant = schedule === "syd-accelerated" ? "accelerated" : "reverse";
      allocated = allocatedInPeriodSydMonthly(
        inst.allocationAmount,
        instStart,
        months,
        periodStartNorm,
        periodEndNorm,
        variant
      );
    }

    const dealNum = (inst.dealNumber ?? "").trim();
    if (dealNum) dealsAllocatedByManual.add(dealNum);

    const matchingTx = transactionsInPeriod.filter(
      (t) => inst.dealNumber && t.dealNumber === inst.dealNumber
    );

    if (matchingTx.length === 0) {
      const customerId = inst.customerId ?? "";
      if (!customerId) return;
      allocationLines.push({
        customerId,
        dealNumber: inst.dealNumber ?? "",
        mainAccount: inst.mainAccount ?? "",
        sourceType: "manual",
        instructionNumber,
        allocatedAmount: allocated,
        transactionAmount: inst.allocationAmount ?? 0,
        dealDate: inst.instructionStartDate,
        allocationEndDate: instEnd,
        allocationType: inst.allocationType ?? "",
        allocationSchedule: schedule,
        allocationPeriodMonths: months,
      });
    } else {
      matchingTx.forEach((t) => {
        allocationLines.push({
          customerId: t.customerId || inst.customerId || "",
          dealNumber: t.dealNumber,
          mainAccount: t.mainAccount,
          sourceType: "manual",
          instructionNumber,
          allocatedAmount: allocated,
          transactionAmount: t.transactionAmount,
          dealDate: inst.instructionStartDate,
          allocationEndDate: instEnd,
          allocationType: inst.allocationType ?? "",
          allocationSchedule: schedule,
          allocationPeriodMonths: months,
        });
      });
    }
  });

  // Second pass: automatic instructions (exclude deals already allocated by manual)
  allocations.forEach((inst, index) => {
    if (inst.instructionType !== "automatic") return;
    const instructionNumber = index + 1;
    const schedule = parseAllocationMethod(inst.allocationMethod);
    if (!schedule) return;
    if (!automaticInstructionEligibleForSearch(inst)) return;

    const months = inst.allocationPeriodMonths ?? 1;
    const matched = getTransactionsForInstruction(inst).filter(
      (t) => !dealsAllocatedByManual.has((t.dealNumber ?? "").trim())
    );

    matched.forEach((t) => {
      const txDate = toYyyyMmDd(t.transactionDate);
      const allocEnd = addMonths(txDate, months);
      let allocated: number;
      if (schedule === "straight") {
        const ov = overlapDates(periodStartNorm, periodEndNorm, txDate, allocEnd);
        const totalAllocDays = daysInclusive(txDate, allocEnd);
        const overlapDays = ov ? daysInclusive(ov[0], ov[1]) : 0;
        allocated =
          totalAllocDays > 0
            ? (t.transactionAmount * overlapDays) / totalAllocDays
            : 0;
      } else {
        const variant = schedule === "syd-accelerated" ? "accelerated" : "reverse";
        allocated = allocatedInPeriodSydMonthly(
          t.transactionAmount,
          txDate,
          months,
          periodStartNorm,
          periodEndNorm,
          variant
        );
      }

      allocationLines.push({
        customerId: t.customerId,
        dealNumber: t.dealNumber,
        mainAccount: t.mainAccount,
        sourceType: "automatic",
        instructionNumber,
        allocatedAmount: allocated,
        transactionAmount: t.transactionAmount,
        dealDate: t.transactionDate,
        allocationEndDate: allocEnd,
        allocationType: allocationTypeFromMainAccount(inst.mainAccount),
        allocationSchedule: schedule,
        allocationPeriodMonths: months,
      });
    });
  });

  // Show only deals whose allocation period [start, end] overlaps the selected period
  const allocationLinesInPeriod = allocationLines.filter((line) => {
    const start = toYyyyMmDd(line.dealDate);
    const end = toYyyyMmDd(line.allocationEndDate);
    if (!start || !end) return false;
    return start <= periodEndNorm && end >= periodStartNorm;
  });

  // Filter by selected allocation type(s) when user clicks donut (empty = show all)
  const allocationLinesInPeriodFiltered =
    selectedAllocationTypes.length === 0
      ? allocationLinesInPeriod
      : allocationLinesInPeriod.filter((line) =>
          selectedAllocationTypes.includes(line.allocationType)
        );

  const allocationLinesForTrend =
    selectedAllocationTypes.length === 0
      ? allocationLines
      : allocationLines.filter((line) =>
          selectedAllocationTypes.includes(line.allocationType)
        );

  // Business insight: positive allocation = income recognition, negative = expense recognition
  const periodIncomeRecognition = allocationLinesInPeriodFiltered.reduce(
    (s, line) => s + (line.allocatedAmount > 0 ? line.allocatedAmount : 0),
    0
  );
  const periodExpenseRecognition = allocationLinesInPeriodFiltered.reduce(
    (s, line) => s + (line.allocatedAmount < 0 ? line.allocatedAmount : 0),
    0
  );
  const periodNetAllocation = periodIncomeRecognition + periodExpenseRecognition;

  // Trending: points = Period start, then each end-of-month in range, then Period end. Net recognition from previous point to current.
  const eomInRange = getEndOfMonthDatesInRange(
    periodStartNorm,
    periodEndNorm
  );
  const trendDates: string[] = [periodStartNorm, ...eomInRange];
  if (trendDates[trendDates.length - 1] !== periodEndNorm) {
    trendDates.push(periodEndNorm);
  }

  const incomeExpenseTrendData = trendDates.map((dateStr, i) => {
    const intervalEnd = dateStr;
    const intervalStart = trendDates[i - 1] ?? dateStr;
    let income = 0;
    let expense = 0;
    allocationLinesForTrend.forEach((line) => {
      const dealDate = toYyyyMmDd(line.dealDate);
      const allocEnd = toYyyyMmDd(line.allocationEndDate);
      if (!dealDate || !allocEnd) return;
      let allocated: number;
      if (line.allocationSchedule === "straight") {
        const ov = overlapDates(
          dealDate,
          allocEnd,
          intervalStart,
          intervalEnd
        );
        if (!ov) return;
        const totalDays = daysInclusive(dealDate, allocEnd);
        const overlapDays = daysInclusive(ov[0], ov[1]);
        if (totalDays <= 0) return;
        allocated = (line.transactionAmount * overlapDays) / totalDays;
      } else {
        const variant =
          line.allocationSchedule === "syd-accelerated"
            ? "accelerated"
            : "reverse";
        allocated = allocatedInPeriodSydMonthly(
          line.transactionAmount,
          dealDate,
          line.allocationPeriodMonths,
          intervalStart,
          intervalEnd,
          variant
        );
        if (allocated === 0) return;
      }
      if (allocated > 0) income += allocated;
      else expense += Math.abs(allocated);
    });
    const day = dateStr.slice(8, 10);
    const month = dateStr.slice(5, 7);
    const shortLabel = `${day}/${month}`;
    return {
      date: dateStr,
      label: shortLabel,
      incomeRecognition: Math.round(income * 100) / 100,
      expenseRecognition: Math.round(expense * 100) / 100,
    };
  });

  const incomeExpenseTrendDataDisplay = incomeExpenseTrendData;

  const allocationsByType = Array.from(
    allocationLinesInPeriodFiltered.reduce((map, line) => {
      const key = line.allocationType || "(no category)";
      const existing = map.get(key) ?? {
        allocationType: key,
        totalAllocated: 0,
        dealsCount: 0,
        totalTransactionAmount: 0,
      };
      existing.totalAllocated += line.allocatedAmount;
      existing.dealsCount += 1;
      existing.totalTransactionAmount += line.transactionAmount;
      map.set(key, existing);
      return map;
    }, new Map<string, { allocationType: string; totalAllocated: number; dealsCount: number; totalTransactionAmount: number }>())
  ).map(([, value]) => value);

  const allocationsByCustomer = Array.from(
    allocationLinesInPeriodFiltered.reduce((map, line) => {
      const key = line.customerId || "(no customer)";
      const existing = map.get(key) ?? {
        customerId: key,
        totalAllocated: 0,
        totalTransactionAmount: 0,
        lines: [] as AllocationLine[],
      };
      existing.totalAllocated += line.allocatedAmount;
      existing.totalTransactionAmount += line.transactionAmount;
      existing.lines.push(line);
      map.set(key, existing);
      return map;
    }, new Map<string, { customerId: string; totalAllocated: number; totalTransactionAmount: number; lines: AllocationLine[] }>())
  ).map(([, value]) => value);

  const uniqueDealsCount = new Set(
    allocationLinesInPeriodFiltered.map((l) => l.dealNumber)
  ).size;
  const averageNetAllocationPerDeal =
    uniqueDealsCount > 0 ? periodNetAllocation / uniqueDealsCount : 0;
  const averageNetAllocationPerCustomer =
    allocationsByCustomer.length > 0
      ? periodNetAllocation / allocationsByCustomer.length
      : 0;
  const averageNetAllocationPerType =
    allocationsByType.length > 0
      ? periodNetAllocation / allocationsByType.length
      : 0;

  // Unfiltered by type (for donut so all segments show and are clickable)
  const allocationsByTypeForPie = Array.from(
    allocationLinesInPeriod.reduce((map, line) => {
      const key = line.allocationType || "(no category)";
      const existing = map.get(key) ?? {
        allocationType: key,
        totalAllocated: 0,
      };
      existing.totalAllocated += line.allocatedAmount;
      map.set(key, existing);
      return map;
    }, new Map<string, { allocationType: string; totalAllocated: number }>())
  ).map(([, value]) => value);

  const toggleAllocationTypeFilter = (typeName: string) => {
    setSelectedAllocationTypes((prev) =>
      prev.includes(typeName)
        ? prev.filter((t) => t !== typeName)
        : [...prev, typeName]
    );
  };

  // Data tab: all deals in period grouped by deal+instruction (same logic as dashboard drill-down)
  const dayBeforePeriodStart = dateMinusOneDay(periodStartNorm);
  const dataTabDealsRows = Array.from(
    allocationLinesInPeriod.reduce(
      (map, line) => {
        const key = `${line.dealNumber}|${line.instructionNumber}`;
        const dealDateNorm = toYyyyMmDd(line.dealDate);
        const allocEndNorm = toYyyyMmDd(line.allocationEndDate);
        const totalAllocDays = daysInclusive(dealDateNorm, allocEndNorm);
        const endOfPrevious =
          allocEndNorm <= dayBeforePeriodStart
            ? allocEndNorm
            : dayBeforePeriodStart;
        const previousDays =
          totalAllocDays > 0 && endOfPrevious >= dealDateNorm
            ? daysInclusive(dealDateNorm, endOfPrevious)
            : 0;
        const previousAllocatedForLine =
          line.allocationSchedule === "straight"
            ? totalAllocDays > 0
              ? (line.transactionAmount * previousDays) / totalAllocDays
              : 0
            : allocatedInPeriodSydMonthly(
                line.transactionAmount,
                dealDateNorm,
                line.allocationPeriodMonths,
                dealDateNorm,
                dayBeforePeriodStart,
                line.allocationSchedule === "syd-accelerated"
                  ? "accelerated"
                  : "reverse"
              );
        const existing = map.get(key) ?? {
          dealNumber: line.dealNumber,
          customerId: line.customerId,
          instructionNumber: line.instructionNumber,
          dealDate: line.dealDate,
          allocationEndDate: line.allocationEndDate,
          totalAllocated: 0,
          totalTransactionAmount: 0,
          previousAllocated: 0,
        };
        existing.totalAllocated += line.allocatedAmount;
        existing.totalTransactionAmount += line.transactionAmount;
        existing.previousAllocated += previousAllocatedForLine;
        map.set(key, existing);
        return map;
      },
      new Map<
        string,
        {
          dealNumber: string;
          customerId: string;
          instructionNumber: number;
          dealDate: string;
          allocationEndDate: string;
          totalAllocated: number;
          totalTransactionAmount: number;
          previousAllocated: number;
        }
      >()
    )
  ).map(([, value]) => value);

  const dataTabSortedRows = useMemo(() => {
    const withRemaining = dataTabDealsRows.map((row) => ({
      ...row,
      remaining:
        row.totalTransactionAmount -
        row.totalAllocated -
        row.previousAllocated,
    }));
    return [...withRemaining].sort((a, b) => {
      let va: string | number =
        (a as Record<string, unknown>)[dataTabSortBy] as string | number | undefined ?? "";
      let vb: string | number =
        (b as Record<string, unknown>)[dataTabSortBy] as string | number | undefined ?? "";
      if (dataTabSortBy === "dealDate" || dataTabSortBy === "allocationEndDate") {
        va = toYyyyMmDd(String(va)) || "";
        vb = toYyyyMmDd(String(vb)) || "";
      }
      if (typeof va === "number" && typeof vb === "number") {
        return dataTabSortDir === "asc" ? va - vb : vb - va;
      }
      const sa = String(va);
      const sb = String(vb);
      const cmp = sa.localeCompare(sb, undefined, { numeric: true });
      return dataTabSortDir === "asc" ? cmp : -cmp;
    });
  }, [dataTabDealsRows, dataTabSortBy, dataTabSortDir]);

  const exportDataTabToCsv = () => {
    const headers = [
      "Deal no.",
      "Customer ID",
      "Allocation start date",
      "Allocation end date",
      "Transaction amount",
      "Allocated in period",
      "Previous allocation",
      "Remaining allocation",
      "Source (instruction #)",
    ];
    const escape = (v: string | number) => {
      const s = String(v);
      if (s.includes(",") || s.includes('"') || s.includes("\n"))
        return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const rows = dataTabSortedRows.map((row) =>
      [
        row.dealNumber,
        row.customerId,
        formatDateDdMmYyyy(row.dealDate),
        formatDateDdMmYyyy(row.allocationEndDate),
        row.totalTransactionAmount.toFixed(2),
        row.totalAllocated.toFixed(2),
        row.previousAllocated.toFixed(2),
        row.remaining.toFixed(2),
        row.instructionNumber,
      ].map(escape).join(",")
    );
    const csv = [headers.join(","), ...rows].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `deals-in-period-${periodStart}-to-${periodEnd}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="app-root">
      <header className="app-header">
        <h1>Accounting Allocation App</h1>
      </header>

      <div className="app-tabs">
        <button
          className={`tab-button ${
            activeTab === "instructions" ? "tab-button--active" : ""
          }`}
          onClick={() => setActiveTab("instructions")}
        >
          Upload
        </button>
        <button
          className={`tab-button ${
            activeTab === "dashboard" ? "tab-button--active" : ""
          }`}
          onClick={() => setActiveTab("dashboard")}
        >
          Instructions
        </button>
        <button
          className={`tab-button ${
            activeTab === "check" ? "tab-button--active" : ""
          }`}
          onClick={() => setActiveTab("check")}
        >
          Dashboard
        </button>
        <button
          className={`tab-button ${
            activeTab === "data" ? "tab-button--active" : ""
          }`}
          onClick={() => setActiveTab("data")}
        >
          Data
        </button>
      </div>

      <main className="app-content">
        {activeTab === "instructions" && (
          <section>
            {sampleDataNote && (
              <div className="upload-summary sample-data-note">{sampleDataNote}</div>
            )}
            <h2>Upload instructions (CSV)</h2>
            <p>
              Upload a CSV file with the following header columns:
              <code>
                instructionType, instructionStartDate, allocationMethod,
                allocationPeriodMonths
              </code>
              . For automatic instructions add:
              <code>mainAccount, instructionEndDate, allocationMonths</code>.
              For manual instructions add (recognition category in column{" "}
              <code>allocationType</code> is required):
              <code>dealNumber, customerId, allocationAmount, allocationType</code> (e.g. REVENUE, SERVICE).
              Automatic instructions derive recognition category from <code>mainAccount</code>: text after the first hyphen (e.g. 4000-SUBSCRIPTION-REVENUE → SUBSCRIPTION-REVENUE).
              {" "}
              <code>allocationMethod</code>: use <code>straight-line</code>, or monthly SYD:{" "}
              <code>SYD (accelerated)</code> (weights n…1 per month) or{" "}
              <code>SYD (reverse)</code> (weights 1…n). <code>allocationPeriodMonths</code> is{" "}
              <code>n</code> (number of monthly SYD periods).
            </p>
            <p>
              You can export from Excel as CSV and upload the file here. After
              upload, switch to the Instructions tab to review the allocations.
            </p>

            <div className="upload-card">
              <label className="file-input-label">
                <span className="file-input-text">
                  Choose CSV file from your computer
                </span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                />
              </label>
              {error && <div className="error-banner">{error}</div>}
              {!error && allocations.length > 0 && (
                <div className="upload-summary">
                  Loaded <strong>{allocations.length}</strong> allocation
                  {allocations.length === 1 ? "" : "s"} from file.
                </div>
              )}
            </div>

            <h2 className="section-heading">Upload transactions (CSV)</h2>
            <p>
              Upload a transactions table (fact) with columns:{" "}
              <code>dealNumber, customerId, mainAccount, transactionDate, transactionAmount</code>.
              <code>mainAccount</code> links each transaction to the right automatic instruction for allocation.
            </p>
            <div className="upload-card">
              <label className="file-input-label">
                <span className="file-input-text">Choose transactions CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleTransactionsFileChange}
                />
              </label>
              {transactionsError && (
                <div className="error-banner">{transactionsError}</div>
              )}
              {!transactionsError && transactions.length > 0 && (
                <div className="upload-summary">
                  Loaded <strong>{transactions.length}</strong> transaction
                  {transactions.length === 1 ? "" : "s"}.
                </div>
              )}
            </div>
          </section>
        )}

        {activeTab === "dashboard" && (
          <section>
            <h2>Instructions</h2>
            <p className="muted">
              Add instructions below or upload a CSV on the Upload tab.
            </p>

            <form
              className="check-allocation-form instruction-insert-form"
              onSubmit={handleAddInstruction}
            >
              <h3>Add instruction</h3>
              <div className="form-row">
                <label>
                  <span className="form-label">Type</span>
                  <select
                    value={instructionForm.instructionType}
                    onChange={(e) =>
                      updateInstructionForm(
                        "instructionType",
                        e.target.value as InstructionType
                      )
                    }
                  >
                    <option value="automatic">Automatic</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                <label>
                  <span className="form-label">Start date</span>
                  <input
                    type="date"
                    value={instructionForm.instructionStartDate}
                    onChange={(e) =>
                      updateInstructionForm("instructionStartDate", e.target.value)
                    }
                    required
                  />
                </label>
                <label>
                  <span className="form-label">Allocation method</span>
                  <select
                    value={instructionForm.allocationMethod}
                    onChange={(e) =>
                      updateInstructionForm("allocationMethod", e.target.value)
                    }
                  >
                    <option value="straight-line">straight-line</option>
                    <option value="SYD (accelerated)">SYD (accelerated)</option>
                    <option value="SYD (reverse)">SYD (reverse)</option>
                  </select>
                </label>
                <label>
                  <span className="form-label">Period (months)</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={instructionForm.allocationPeriodMonths}
                    onChange={(e) =>
                      updateInstructionForm("allocationPeriodMonths", e.target.value)
                    }
                    required
                  />
                </label>
              </div>

              {instructionForm.instructionType === "automatic" ? (
                <div className="form-row">
                  <label>
                    <span className="form-label">Main account</span>
                    <input
                      type="text"
                      value={instructionForm.mainAccount}
                      onChange={(e) =>
                        updateInstructionForm("mainAccount", e.target.value)
                      }
                      placeholder="e.g. 4000-REVENUE"
                    />
                  </label>
                  <label>
                    <span className="form-label">End date (optional)</span>
                    <input
                      type="date"
                      value={instructionForm.instructionEndDate}
                      onChange={(e) =>
                        updateInstructionForm("instructionEndDate", e.target.value)
                      }
                    />
                  </label>
                  <label className="form-label-with-info">
                    <span className="form-label-row">
                      <span className="form-label">Allocation months (optional)</span>
                      <button
                        type="button"
                        className="field-info-btn"
                        onClick={() =>
                          setShowAllocationMonthsInfo((open) => !open)
                        }
                        aria-expanded={showAllocationMonthsInfo}
                        aria-controls="allocation-months-info"
                        aria-label="About allocation months"
                        title="About allocation months"
                      >
                        i
                      </button>
                    </span>
                    <input
                      type="text"
                      value={instructionForm.allocationMonths}
                      onChange={(e) =>
                        updateInstructionForm("allocationMonths", e.target.value)
                      }
                      placeholder="e.g. 1;2;3;4;5;6"
                    />
                    {showAllocationMonthsInfo && (
                      <div
                        id="allocation-months-info"
                        className="field-info-banner"
                        role="note"
                      >
                        If you leave this field empty, this instruction will apply
                        every month.
                      </div>
                    )}
                  </label>
                </div>
              ) : (
                <div className="form-row">
                  <label>
                    <span className="form-label">Deal number</span>
                    <input
                      type="text"
                      value={instructionForm.dealNumber}
                      onChange={(e) =>
                        updateInstructionForm("dealNumber", e.target.value)
                      }
                      placeholder="9XXXX"
                    />
                  </label>
                  <label>
                    <span className="form-label">Customer ID</span>
                    <input
                      type="text"
                      value={instructionForm.customerId}
                      onChange={(e) =>
                        updateInstructionForm("customerId", e.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span className="form-label">Allocation amount</span>
                    <input
                      type="number"
                      step="any"
                      value={instructionForm.allocationAmount}
                      onChange={(e) =>
                        updateInstructionForm("allocationAmount", e.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span className="form-label">Recognition category</span>
                    <input
                      type="text"
                      value={instructionForm.allocationType}
                      onChange={(e) =>
                        updateInstructionForm("allocationType", e.target.value)
                      }
                      placeholder="e.g. REVENUE, SERVICE"
                    />
                  </label>
                </div>
              )}

              <div className="form-row form-row--actions">
                <button type="submit" className="instruction-insert-form__submit">
                  Add instruction
                </button>
              </div>

              {instructionFormError && (
                <div className="error-banner">{instructionFormError}</div>
              )}
              {instructionFormSuccess && (
                <div className="upload-summary">{instructionFormSuccess}</div>
              )}
            </form>

            {allocations.length === 0 ? (
              <p>
                No instructions yet. Add one above or upload a CSV on the Upload
                tab.
              </p>
            ) : (
              <div className="table-wrapper">
                <table className="allocations-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Status</th>
                      <th>Type</th>
                      <th>Recognition category</th>
                      <th>Start date</th>
                      <th>Method</th>
                      <th>Period (months)</th>
                      <th>Main account (auto)</th>
                      <th>End date (auto)</th>
                      <th>Allocation months (auto)</th>
                      <th>Deal no. (manual)</th>
                      <th>Customer ID (manual)</th>
                      <th>Allocation amount (manual)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocations.map((row, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        <td>
                          <span
                            className={`instruction-status-dot ${isInstructionActive(row) ? "instruction-status-dot--active" : "instruction-status-dot--inactive"}`}
                            title={isInstructionActive(row) ? "Active" : "Not active"}
                            aria-label={isInstructionActive(row) ? "Active" : "Not active"}
                          />
                        </td>
                        <td>{row.instructionType}</td>
                        <td>
                          {row.instructionType === "automatic"
                            ? allocationTypeFromMainAccount(row.mainAccount)
                            : (row.allocationType ?? "")}
                        </td>
                        <td>{formatDateDdMmYyyy(row.instructionStartDate)}</td>
                        <td>{row.allocationMethod}</td>
                        <td>
                          {row.allocationPeriodMonths ?? ""}
                        </td>
                        <td>
                          {row.instructionType === "automatic"
                            ? row.mainAccount
                            : ""}
                        </td>
                        <td>
                          {row.instructionType === "automatic" ? (
                            isInstructionActive(row) &&
                            editingEndDate?.index === index ? (
                              <div className="end-date-edit">
                                <input
                                  type="date"
                                  value={
                                    editingEndDate.index === index
                                      ? editingEndDate.value
                                      : ""
                                  }
                                  min={todayStr}
                                  onChange={(e) =>
                                    setEditingEndDate((prev) =>
                                      prev && prev.index === index
                                        ? { ...prev, value: e.target.value }
                                        : prev
                                    )
                                  }
                                  className="end-date-edit__input"
                                  aria-label="End date"
                                />
                                <div className="end-date-edit__actions">
                                  <button
                                    type="button"
                                    className="end-date-edit__btn end-date-edit__btn--save"
                                    onClick={() => saveEndDate(index)}
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="end-date-edit__btn end-date-edit__btn--cancel"
                                    onClick={cancelEditEndDate}
                                  >
                                    Cancel
                                  </button>
                                  {row.instructionEndDate &&
                                    toYyyyMmDd(row.instructionEndDate) >=
                                      todayStr && (
                                      <button
                                        type="button"
                                        className="end-date-edit__btn end-date-edit__btn--remove"
                                        onClick={() => removeEndDate(index)}
                                        title="Remove end date"
                                        aria-label="Remove end date"
                                      >
                                        Remove
                                      </button>
                                    )}
                                </div>
                                {endDateEditError &&
                                  editingEndDate?.index === index && (
                                    <span className="end-date-edit__error">
                                      {endDateEditError}
                                    </span>
                                  )}
                              </div>
                            ) : isInstructionActive(row) ? (
                              <div className="end-date-edit-inline">
                                <span>
                                  {row.instructionEndDate
                                    ? formatDateDdMmYyyy(
                                        row.instructionEndDate
                                      )
                                    : "—"}
                                </span>
                                <button
                                  type="button"
                                  className="end-date-edit__btn end-date-edit__btn--edit"
                                  onClick={() => startEditEndDate(index)}
                                  title="Edit end date"
                                  aria-label="Edit end date"
                                >
                                  Edit
                                </button>
                              </div>
                            ) : (
                              formatDateDdMmYyyy(row.instructionEndDate ?? "")
                            )
                          ) : (
                            ""
                          )}
                        </td>
                        <td>
                          {row.instructionType === "automatic"
                            ? row.allocationMonths
                            : ""}
                        </td>
                        <td>
                          {row.instructionType === "manual"
                            ? row.dealNumber
                            : ""}
                        </td>
                        <td>
                          {row.instructionType === "manual"
                            ? row.customerId
                            : ""}
                        </td>
                        <td>
                          {row.instructionType === "manual" &&
                          row.allocationAmount != null
                            ? row.allocationAmount.toLocaleString()
                            : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "check" && (
          <section>
            <h2>Dashboard</h2>
            <p>
              Transactions are matched from the uploaded transactions table
              (dealNumber, customerId, mainAccount, transactionDate, transactionAmount).
              Set the period below to filter which transactions to consider;
              each automatic instruction then matches transactions whose date
              falls within the instruction&apos;s start/end and allocates amounts
              according to the instruction.
            </p>

            <DashboardDataFilters
              periodStartNorm={periodStartNorm}
              periodEndNorm={periodEndNorm}
              onPeriodStartChange={setPeriodStart}
              onPeriodEndChange={setPeriodEnd}
              txnStartFilterFrom={allocStartFilterFrom}
              txnStartFilterTo={allocStartFilterTo}
              onTxnStartFilterFromChange={setAllocStartFilterFrom}
              onTxnStartFilterToChange={setAllocStartFilterTo}
              txnStartFilterInvalid={txnStartFilterInvalid}
            />

            {transactions.length === 0 || allocationsByCustomer.length === 0 ? (
              <p className="muted">
                Upload allocations and transactions in the Upload tab first.
              </p>
            ) : (
              <>
                {/* Dashboard KPIs – positive = income recognition, negative = expense recognition */}
                <div className="dashboard-kpis">
                  <div
                    className={`kpi-card kpi-card--net ${
                      periodNetAllocation >= 0 ? "kpi-card--income" : "kpi-card--expense"
                    }`}
                  >
                    <span className="kpi-label">Net recognition in period</span>
                    <span className="kpi-value">
                      {periodNetAllocation >= 0 ? "" : "−"}
                      {Math.abs(periodNetAllocation).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                    <span className="kpi-sublabel">
                      {periodNetAllocation >= 0
                        ? "Income recognition"
                        : "Expense recognition"}
                    </span>
                  </div>
                  <div className="kpi-card kpi-card--income">
                    <span className="kpi-label">Income recognition</span>
                    <span className="kpi-value">
                      {periodIncomeRecognition.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                  <div className="kpi-card kpi-card--expense">
                    <span className="kpi-label">Expense recognition</span>
                    <span className="kpi-value">
                      −
                      {Math.abs(periodExpenseRecognition).toLocaleString(
                        undefined,
                        {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }
                      )}
                    </span>
                  </div>
                  <div
                    className={`kpi-card ${
                      averageNetAllocationPerType >= 0
                        ? "kpi-card--income"
                        : "kpi-card--expense"
                    }`}
                  >
                    <span className="kpi-label">Recognition categories</span>
                    <span className="kpi-value">
                      {averageNetAllocationPerType >= 0 ? "" : "−"}
                      {Math.abs(averageNetAllocationPerType).toLocaleString(
                        undefined,
                        {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }
                      )}
                    </span>
                    <span className="kpi-sublabel">
                      Avg. net per category · {allocationsByType.length}{" "}
                      categor{allocationsByType.length === 1 ? "y" : "ies"}
                    </span>
                  </div>
                  <div
                    className={`kpi-card ${
                      averageNetAllocationPerCustomer >= 0
                        ? "kpi-card--income"
                        : "kpi-card--expense"
                    }`}
                  >
                    <span className="kpi-label">Customers</span>
                    <span className="kpi-value">
                      {averageNetAllocationPerCustomer >= 0 ? "" : "−"}
                      {Math.abs(
                        averageNetAllocationPerCustomer
                      ).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                    <span className="kpi-sublabel">
                      Avg. net per customer · {allocationsByCustomer.length}{" "}
                      customer{allocationsByCustomer.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div
                    className={`kpi-card ${
                      averageNetAllocationPerDeal >= 0
                        ? "kpi-card--income"
                        : "kpi-card--expense"
                    }`}
                  >
                    <span className="kpi-label">Deals</span>
                    <span className="kpi-value">
                      {averageNetAllocationPerDeal >= 0 ? "" : "−"}
                      {Math.abs(averageNetAllocationPerDeal).toLocaleString(
                        undefined,
                        {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }
                      )}
                    </span>
                    <span className="kpi-sublabel">
                      Avg. net per deal ·{" "}
                      {allocationsByType.reduce((s, r) => s + r.dealsCount, 0)}{" "}
                      deal
                      {allocationsByType.reduce((s, r) => s + r.dealsCount, 0) ===
                      1
                        ? ""
                        : "s"}
                    </span>
                  </div>
                </div>

                {/* Income vs expense recognition – net from last end-of-month */}
                <div className="chart-card chart-card--full">
                  <h4>Income vs expense recognition in period</h4>
                  <p className="chart-description">
                    Net recognition from previous end-of-month to each end-of-month. Green = net income recognition (positive allocations); red = net expense recognition (absolute value of negative allocations).
                  </p>
                  <div className="chart-container chart-container--short">
                    <ResponsiveContainer width="100%" height={280}>
                      <LineChart
                        data={incomeExpenseTrendDataDisplay}
                        margin={{ top: 12, right: 24, left: 8, bottom: 24 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="rgba(148, 163, 184, 0.25)"
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fill: "#94a3b8", fontSize: 12 }}
                          tickLine={{ stroke: "rgba(148, 163, 184, 0.4)" }}
                        />
                        <YAxis
                          tick={{ fill: "#94a3b8", fontSize: 12 }}
                          tickLine={{ stroke: "rgba(148, 163, 184, 0.4)" }}
                          tickFormatter={(v) =>
                            v >= 1000 ? `${v / 1000}k` : String(v)
                          }
                        />
                        <Tooltip
                          contentStyle={{
                            background: "rgba(15, 23, 42, 0.98)",
                            border: "1px solid rgba(148, 163, 184, 0.5)",
                            borderRadius: "10px",
                            color: "#e5e7eb",
                          }}
                          labelFormatter={(_, payload) =>
                            payload?.[0]?.payload?.date
                              ? formatDateDdMmYyyy(payload[0].payload.date)
                              : ""
                          }
                          formatter={(value: unknown, name: unknown) => [
                            Number(value).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            }),
                            name === "incomeRecognition"
                              ? "Net income recognition"
                              : "Net expense recognition",
                          ]}
                        />
                        <Line
                          type="monotone"
                          dataKey="incomeRecognition"
                          name="Net income recognition"
                          stroke="rgba(34, 197, 94, 0.95)"
                          strokeWidth={2}
                          dot={{ fill: "rgba(34, 197, 94, 0.95)", r: 4 }}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="expenseRecognition"
                          name="Net expense recognition"
                          stroke="rgba(239, 68, 68, 0.95)"
                          strokeWidth={2}
                          dot={{ fill: "rgba(239, 68, 68, 0.95)", r: 4 }}
                          connectNulls
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="chart-card chart-card--full">
                  <h4>Recognition mix by category</h4>
                  {selectedAllocationTypes.length > 0 && (
                    <p className="chart-filter-hint">
                      Filter by category: {selectedAllocationTypes.join(", ")}{" "}
                      <button
                        type="button"
                        className="chart-filter-clear"
                        onClick={() => setSelectedAllocationTypes([])}
                      >
                        Clear filter
                      </button>
                      <span className="chart-filter-click">
                        {" "}
                        — Click a segment to toggle filter
                      </span>
                    </p>
                  )}
                  {selectedAllocationTypes.length === 0 && (
                    <p className="chart-filter-hint">
                      Click a segment to filter the dashboard by that category
                    </p>
                  )}
                  <div className="chart-container chart-container--pie">
                    <ResponsiveContainer width="100%" height={260}>
                      <PieChart>
                        <Pie
                          data={allocationsByTypeForPie.map((r) => ({
                            name: r.allocationType,
                            value: Math.abs(
                              Math.round(r.totalAllocated * 100) / 100
                            ),
                          }))}
                          cx="50%"
                          cy="50%"
                          innerRadius={60}
                          outerRadius={90}
                          paddingAngle={2}
                          dataKey="value"
                          label={({ name, percent }) =>
                            `${name} ${((percent ?? 0) * 100).toFixed(0)}%`
                          }
                          onClick={(data: { name?: string }) => {
                            if (data?.name)
                              toggleAllocationTypeFilter(data.name);
                          }}
                          style={{ cursor: "pointer" }}
                        >
                          {allocationsByTypeForPie.map((r, i) => {
                            const isSelected =
                              selectedAllocationTypes.includes(r.allocationType);
                            return (
                              <Cell
                                key={r.allocationType}
                                fill={recognitionCategoryColor(
                                  r.allocationType,
                                  i
                                )}
                                stroke={isSelected ? "#e5e7eb" : undefined}
                                strokeWidth={isSelected ? 3 : 0}
                              />
                            );
                          })}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            background: "rgba(15, 23, 42, 0.98)",
                            border: "1px solid rgba(148, 163, 184, 0.5)",
                            borderRadius: "10px",
                            color: "#e5e7eb",
                          }}
                          formatter={(value: unknown) => [
                            Number(value).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            }),
                            "Recognized",
                          ]}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Dashboard Charts */}
                <div className="dashboard-charts">
                  <div className="chart-card">
                    <h4>Most influential customers</h4>
                    <div className="chart-container">
                      <ResponsiveContainer width="100%" height={280}>
                        <BarChart
                          data={[...allocationsByCustomer]
                            .sort((a, b) => Math.abs(b.totalAllocated) - Math.abs(a.totalAllocated))
                            .slice(0, 10)
                            .map((r) => ({
                              name: r.customerId,
                              allocated:
                                Math.round(r.totalAllocated * 100) / 100,
                            }))}
                          layout="vertical"
                          margin={{ top: 8, right: 40, left: 70, bottom: 8 }}
                        >
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148, 163, 184, 0.25)"
                          />
                          <XAxis
                            type="number"
                            tick={{ fill: "#94a3b8", fontSize: 12 }}
                            tickFormatter={(v) =>
                              v >= 1000 ? `${v / 1000}k` : String(v)
                            }
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            tick={{ fill: "#94a3b8", fontSize: 11 }}
                            width={66}
                          />
                          <Tooltip
                            cursor={false}
                            contentStyle={{
                              background: "rgba(15, 23, 42, 0.98)",
                              border: "1px solid rgba(148, 163, 184, 0.5)",
                              borderRadius: "10px",
                              color: "#e5e7eb",
                            }}
                            content={(props) => {
                              if (!props?.active || !props.payload?.length)
                                return null;
                              const value = Number(props.payload[0]?.value);
                              const isNegative = value < 0;
                              const valueColor = isNegative
                                ? "#fca5a5"
                                : "#86efac";
                              return (
                                <div className="tooltip-customer-alloc">
                                  <span style={{ color: "#e5e7eb" }}>
                                    {props.label}
                                  </span>
                                  <span style={{ color: valueColor }}>
                                    {value.toLocaleString(undefined, {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    })}
                                  </span>
                                </div>
                              );
                            }}
                          />
                          <Bar
                            dataKey="allocated"
                            radius={[0, 4, 4, 0]}
                            name="Recognized"
                            activeBar={false}
                          >
                            {[...allocationsByCustomer]
                              .sort((a, b) => Math.abs(b.totalAllocated) - Math.abs(a.totalAllocated))
                              .slice(0, 10)
                              .map((r) => (
                                <Cell
                                  key={r.customerId}
                                  fill={
                                    r.totalAllocated < 0
                                      ? "rgba(239, 68, 68, 0.85)"
                                      : "rgba(34, 197, 94, 0.8)"
                                  }
                                />
                              ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

              </>
            )}
          </section>
        )}

        {activeTab === "data" && (
          <section>
            <h2>Data</h2>
            <p>
              All deals with allocation in the selected period. Use the period
              filter below to change the range.
            </p>
            <DashboardDataFilters
              periodStartNorm={periodStartNorm}
              periodEndNorm={periodEndNorm}
              onPeriodStartChange={setPeriodStart}
              onPeriodEndChange={setPeriodEnd}
              txnStartFilterFrom={allocStartFilterFrom}
              txnStartFilterTo={allocStartFilterTo}
              onTxnStartFilterFromChange={setAllocStartFilterFrom}
              onTxnStartFilterToChange={setAllocStartFilterTo}
              txnStartFilterInvalid={txnStartFilterInvalid}
            />
            {transactions.length === 0 || allocationsByCustomer.length === 0 ? (
              <p className="muted">
                Upload allocations and transactions in the Upload tab first.
              </p>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                  <h3 style={{ margin: 0 }}>
                    Deals in period ({formatDateDdMmYyyy(periodStartNorm)} to{" "}
                    {formatDateDdMmYyyy(periodEndNorm)}
                    {(allocStartFilterFrom || allocStartFilterTo) &&
                      !txnStartFilterInvalid && (
                        <>
                          , transaction start date{" "}
                          {allocStartFilterFrom
                            ? formatYyyyMmAsMmYyyy(allocStartFilterFrom)
                            : "…"}
                          {" – "}
                          {allocStartFilterTo
                            ? formatYyyyMmAsMmYyyy(allocStartFilterTo)
                            : "…"}
                        </>
                      )}
                    )
                  </h3>
                  <button
                    type="button"
                    className="export-csv-button"
                    onClick={exportDataTabToCsv}
                  >
                    Export to CSV
                  </button>
                </div>
                <p className="muted" style={{ marginBottom: 8 }}>
                  Click a column header to sort; click again to reverse.
                </p>
                <div className="table-wrapper">
                  <table className="allocations-table">
                    <thead>
                      <tr>
                        {[
                          { key: "dealNumber", label: "Deal no." },
                          { key: "customerId", label: "Customer ID" },
                          { key: "dealDate", label: "Allocation start date" },
                          {
                            key: "allocationEndDate",
                            label: "Allocation end date",
                          },
                          { key: "totalTransactionAmount", label: "Transaction amount" },
                          { key: "totalAllocated", label: "Allocated in period" },
                          {
                            key: "previousAllocated",
                            label: "Previous allocation",
                          },
                          { key: "remaining", label: "Remaining allocation" },
                          {
                            key: "instructionNumber",
                            label: "Source (instruction #)",
                          },
                        ].map(({ key, label }) => {
                          const isActive = dataTabSortBy === key;
                          return (
                            <th
                              key={key}
                              className="allocations-table--sortable"
                              onClick={() => {
                                setDataTabSortBy(key);
                                setDataTabSortDir((d) =>
                                  isActive ? (d === "asc" ? "desc" : "asc") : "asc"
                                );
                              }}
                            >
                              {label}
                              {isActive && (
                                <span className="sort-indicator">
                                  {dataTabSortDir === "asc" ? " ↑" : " ↓"}
                                </span>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {dataTabSortedRows.map((row, idx) => (
                          <tr key={idx}>
                            <td>{row.dealNumber}</td>
                            <td>{row.customerId}</td>
                            <td>{formatDateDdMmYyyy(row.dealDate)}</td>
                            <td>
                              {formatDateDdMmYyyy(row.allocationEndDate)}
                            </td>
                            <td>
                              {row.totalTransactionAmount.toLocaleString(
                                undefined,
                                {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                }
                              )}
                            </td>
                            <td>
                              {row.totalAllocated.toLocaleString(undefined, {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td>
                              {row.previousAllocated.toLocaleString(undefined, {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td>
                              {row.remaining.toLocaleString(undefined, {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td>{row.instructionNumber}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

export default App;