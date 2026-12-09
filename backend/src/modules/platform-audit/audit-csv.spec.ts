import { describe, expect, it } from 'vitest';
import type { AuditEntry } from './audit-entry.js';
import { AUDIT_CSV_COLUMNS, AUDIT_EXPORT_MAX_ROWS, auditCsv, csvCell } from './audit-csv.js';

const entry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  at: '2026-12-01T10:00:00.000Z',
  type: 'COMPANY_STATUS',
  action: 'COMPANY_SUSPENDED',
  actor: { id: 'a1', name: 'Owner One' },
  company: { id: 'c1', name: 'Al Quds Logistics' },
  reason: 'Late payment',
  details: { status: { from: 'ACTIVE', to: 'SUSPENDED' } },
  ...overrides,
});
const lines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('BR-053 audit CSV', () => {
  it('caps an export at 10,000 rows', () => {
    expect(AUDIT_EXPORT_MAX_ROWS).toBe(10_000);
  });
  it('starts with a UTF-8 BOM so Arabic opens correctly in Excel, then a header and CRLF rows', () => {
    const csv = auditCsv([entry()]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const [header, row] = lines(csv);
    expect(header!.split(',')).toEqual(AUDIT_CSV_COLUMNS.map((column) => column.header));
    expect(row).toContain('Owner One');
    expect(row).toContain('Al Quds Logistics');
    expect(lines(csv)).toHaveLength(3); // header, one row, trailing empty after the final CRLF
  });
  it('exports only the fields the audit list shows, never identifiers', () => {
    const csv = auditCsv([entry()]);
    expect(csv).not.toContain('a1');
    expect(csv).not.toContain('c1,');
    expect(AUDIT_CSV_COLUMNS.map((column) => column.header)).not.toContain('id');
    for (const column of AUDIT_CSV_COLUMNS) expect(column.header).not.toMatch(/id$/i);
  });
  it('quotes cells that contain commas, quotes or line breaks', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(7)).toBe('7');
  });
  it.each(['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tTAB', '\rCR', '=HYPERLINK("http://evil","x")'])('neutralises the formula %j', (value) => {
    const cell = csvCell(value);
    const text = cell.startsWith('"') ? cell.slice(1, -1).replace(/""/g, '"') : cell;
    expect(text.startsWith("'")).toBe(true);
    expect(text.slice(1)).toBe(value);
  });
  it('neutralises formulas typed into the reason and company name of a row', () => {
    const csv = auditCsv([entry({ reason: '=cmd|\' /C calc\'!A0', company: { id: 'c1', name: '@evil' } })]);
    const row = lines(csv)[1]!;
    expect(row).toContain("'@evil");
    expect(row).toContain("\"'=cmd|' /C calc'!A0\"".replace("\"'=cmd|' /C calc'!A0\"", "'=cmd|' /C calc'!A0"));
  });
  it('leaves harmless text starting with a letter or Arabic untouched', () => {
    expect(csvCell('شركة القدس')).toBe('شركة القدس');
    expect(csvCell('Paid 100')).toBe('Paid 100');
  });
  it('writes details: status change, plan, period, limit, payment, member and grace days', () => {
    const row = lines(
      auditCsv([
        entry({
          type: 'PAYMENTS',
          action: 'PAYMENT_RECORDED',
          details: {
            status: { from: 'ACTIVE', to: 'SUSPENDED' },
            plan: { nameEn: 'Basic', nameAr: 'الأساسية', version: 2 },
            previousPlan: { nameEn: 'Legacy', nameAr: 'القديمة', version: 1 },
            period: { from: '2026-01-01', to: '2026-12-31' },
            limit: { key: 'maxDrivers', value: 20 },
            until: '2027-01-01',
            payment: { amount: '150.00', currency: 'ILS', note: 'Cash' },
            member: { name: 'Sara', email: 'sara@example.invalid' },
            active: false,
            graceDays: { from: 7, to: 14 },
          },
        }),
      ]),
    )[1]!;
    for (const part of ['ACTIVE', 'SUSPENDED', 'Basic v2', 'Legacy v1', '2026-01-01', '2026-12-31', 'maxDrivers', '20', '2027-01-01', '150.00', 'ILS', 'Cash', 'Sara', 'sara@example.invalid', 'Inactive', '7', '14'])
      expect(row).toContain(part);
  });
  it('renders an unlimited limit and a missing actor clearly', () => {
    const row = lines(auditCsv([entry({ actor: null, details: { limit: { key: 'maxMerchants', value: null } } })]))[1]!;
    expect(row).toContain('System');
    expect(row).toContain('Unlimited');
  });
  it('returns only the header for no entries', () => {
    expect(lines(auditCsv([]))).toHaveLength(2);
  });
});
