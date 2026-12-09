import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CompanyProfileDto } from './companies.dto.js';

const base = { name: 'Fixture Logistics', revision: 1 };
const errors = async (input: Record<string, unknown>) =>
  (await validate(plainToInstance(CompanyProfileDto, { ...base, ...input }), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

describe('OD-212 company profile fields', () => {
  it('stays valid without the new fields, so the status page resubmission is unchanged', async () => {
    expect(await errors({})).toEqual([]);
    expect(await errors({ phone: '0591234567', address: 'Al-Irsal Street' })).toEqual([]);
  });
  it('accepts a valid email, website and tax number, and empty strings that clear them', async () => {
    expect(await errors({ email: 'Info@Fixture.example', website: 'https://fixture.example/about?x=1', taxNumber: 'IL 514-123.456/7_A' })).toEqual([]);
    expect(await errors({ email: '', website: '', taxNumber: '' })).toEqual([]);
    expect(await errors({ website: 'http://fixture.example' })).toEqual([]);
  });
  it('normalizes the email like every identity (trimmed, lower case) and trims the other texts', () => {
    const dto = plainToInstance(CompanyProfileDto, { ...base, email: '  Info@Fixture.EXAMPLE ', website: ' https://fixture.example ', taxNumber: ' 123 ' });
    expect(dto.email).toBe('info@fixture.example');
    expect(dto.website).toBe('https://fixture.example');
    expect(dto.taxNumber).toBe('123');
  });
  it('rejects a malformed or oversized email', async () => {
    expect(await errors({ email: 'not-an-email' })).toEqual(['email']);
    expect(await errors({ email: `${'a'.repeat(250)}@x.example` })).toEqual(['email']);
  });
  it.each([
    'javascript:alert(1)', 'data:text/html,<script>1</script>', 'ftp://fixture.example', 'file:///etc/passwd', '//fixture.example',
    'fixture.example', 'https://user:secret@fixture.example', 'https://fixture example', 'https://', 'http://localhost',
  ])('rejects the website %s (http or https addresses only)', async (website) => {
    expect(await errors({ website })).toEqual(['website']);
  });
  it('rejects a website longer than 2048 characters', async () => {
    expect(await errors({ website: `https://fixture.example/${'a'.repeat(2030)}` })).toEqual(['website']);
  });
  it.each(['<script>', '12;DROP', 'a'.repeat(41), '-123', '12\n34', "12'34", '１２＜３'])('rejects the tax number %j', async (taxNumber) => {
    expect(await errors({ taxNumber })).toEqual(['taxNumber']);
  });
  it('accepts Arabic letters and digits in a tax number', async () => {
    expect(await errors({ taxNumber: 'ض ٥١٤-٢٣' })).toEqual([]);
  });
  it('still refuses protected company fields', async () => {
    expect(await errors({ currency: 'USD' })).toEqual(['currency']);
    expect(await errors({ approvalStatus: 'ACTIVE' })).toEqual(['approvalStatus']);
  });
});
