import type { AuditEntry } from './audit-entry.js';

/** FR-PL-04 / BR-053: one export holds at most this many rows. */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;

const planText = (plan: { nameEn: string; version: number } | null | undefined) => (plan ? `${plan.nameEn} v${plan.version}` : null);

/** Only what the audit list and its row details show; no identifiers. */
export const AUDIT_CSV_COLUMNS: { header: string; value: (entry: AuditEntry) => string | number | null | undefined }[] = [
  { header: 'When (UTC)', value: (e) => e.at },
  { header: 'Who', value: (e) => (e.actor ? e.actor.name ?? 'Former team member' : 'System') },
  { header: 'Type', value: (e) => e.type },
  { header: 'Action', value: (e) => e.action },
  { header: 'Company', value: (e) => e.company?.name ?? null },
  { header: 'Reason', value: (e) => e.reason },
  { header: 'Status from', value: (e) => e.details.status?.from ?? null },
  { header: 'Status to', value: (e) => e.details.status?.to },
  { header: 'Plan', value: (e) => planText(e.details.plan) },
  { header: 'Previous plan', value: (e) => planText(e.details.previousPlan) },
  { header: 'Period from', value: (e) => e.details.period?.from },
  { header: 'Period to', value: (e) => e.details.period?.to ?? null },
  { header: 'Limit', value: (e) => e.details.limit?.key },
  { header: 'New limit', value: (e) => (e.details.limit && e.details.limit.value !== undefined ? (e.details.limit.value === null ? 'Unlimited' : e.details.limit.value) : null) },
  { header: 'Until', value: (e) => e.details.until },
  { header: 'Amount', value: (e) => e.details.payment?.amount },
  { header: 'Currency', value: (e) => e.details.payment?.currency },
  { header: 'Note', value: (e) => e.details.payment?.note ?? null },
  { header: 'Team member', value: (e) => e.details.member?.name ?? null },
  { header: 'Email', value: (e) => e.details.member?.email ?? null },
  { header: 'Access', value: (e) => (e.details.active === undefined ? null : e.details.active ? 'Active' : 'Inactive') },
  { header: 'Grace from (days)', value: (e) => e.details.graceDays?.from },
  { header: 'Grace to (days)', value: (e) => e.details.graceDays?.to },
];

/** A spreadsheet runs a cell that starts with one of these as a formula (CSV/formula injection). */
const FORMULA_START = /^[=+\-@\t\r\n]/;

/** One CSV cell: formulas neutralised with a leading apostrophe, then RFC 4180 quoting. */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** UTF-8 with a BOM so Arabic opens correctly in Excel; CRLF line ends. */
export function auditCsv(entries: AuditEntry[]): string {
  const rows = [AUDIT_CSV_COLUMNS.map((column) => column.header).join(',')];
  for (const entry of entries) rows.push(AUDIT_CSV_COLUMNS.map((column) => csvCell(column.value(entry))).join(','));
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
