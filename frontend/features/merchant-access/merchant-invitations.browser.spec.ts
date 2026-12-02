import { createServer, type Server } from 'node:http';
import { expect, test, type Page } from '@playwright/test';

const companyId = '10000000-0000-4000-8000-000000000001';
const merchantId = '10000000-0000-4000-8000-000000000003';
const invitationId = '10000000-0000-4000-8000-000000000004';
const token = 'a'.repeat(64);
const timestamp = '2026-12-01T12:00:00Z';
let backend: Server;
let role: string;
let issued: boolean;
let revoked: boolean;
let readsFail: boolean;
let delivery: string;
let activationStatus: 'PENDING' | 'ACTIVE';
let merchantActive: boolean;
let writes: { method: string; body: unknown }[];
let activationOrigin: string;

// OD-50 journey as the server derives it for these fixture states (admin only).
function journey() {
  const pending = activationStatus === 'PENDING';
  const open = issued && !revoked;
  return {
    steps: [
      { step: 'ADDED', state: 'done' },
      { step: 'INVITATION', state: !pending || open ? 'done' : 'current' },
      { step: 'ACTIVE', state: !pending ? 'done' : open ? 'current' : 'upcoming' },
      { step: 'FIRST_PARCEL', state: pending ? 'upcoming' : 'current' },
    ],
    invitation: pending ? (open ? { state: 'PENDING', invitationId } : { state: 'NONE', invitationId: null }) : { state: 'NOT_REQUIRED', invitationId: null },
    nextAction: !merchantActive ? null : pending ? (open ? 'RESEND' : 'INVITE') : 'CREATE_PARCEL',
  };
}

test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://fixture.invalid').pathname;
    let raw = ''; for await (const chunk of req) raw += chunk;
    res.setHeader('Content-Type', 'application/json');
    let data: unknown;
    if (path === '/auth/session') data = { id: '10000000-0000-4000-8000-000000000002', name: 'Fixture admin', email: null, role, orgId: companyId, company: { id: companyId, name: 'Fixture company', currency: "ILS" } };
    else if (path === '/parcels/config') data = { companyId, capabilities: Object.fromEntries(['view','manageMerchants','manageParcels','manageReturns','viewFinance','collect','remit','createSettlements','approveSettlements','paySettlements'].map(key => [key,true])), transitions: {}, currencies: ['ILS'] };
    else if (path.startsWith(`/operations/merchants/${merchantId}/invitations`)) {
      if (req.method !== 'GET') writes.push({ method: req.method ?? '', body: raw ? JSON.parse(raw) : null });
      if (req.method === 'POST') issued = true;
      if (req.method === 'DELETE') revoked = true;
      if (readsFail && req.method === 'GET') res.statusCode = 503;
      const invitation = { companyId, merchantId, id: invitationId, email: 'owner@example.com', role: 'OWNER', permissions: [], state: revoked ? 'REVOKED' : 'PENDING', expiresAt: timestamp, createdAt: timestamp, acceptedAt: null, revokedAt: revoked ? timestamp : null };
      data = req.method === 'POST' ? { ...invitation, token, activationUrl: `${activationOrigin}/merchant/activate#token=${token}`, delivery } : req.method === 'DELETE' ? { companyId, merchantId, revoked: true } : { companyId, merchantId, items: issued ? [invitation] : [] };
    } else if (path === `/merchants/business/${merchantId}`) data = { companyId, merchant: { id: merchantId, companyId, name: 'Fixture business merchant', contactName: 'Fixture contact', phone: '+970599000000', pickupAddress: 'Fixture pickup address', city: 'Fixture city', active: merchantActive, activationStatus, legacyActivation: activationStatus === 'ACTIVE', currency: 'ILS', deliveryFee: '15.00', returnFee: '5.00', serviceFee: '0.00', feePayer: 'MERCHANT', returnFeePolicy: 'ON_MERCHANT_HANDOFF', revision: 1, createdAt: timestamp, updatedAt: timestamp }, statistics: {}, balances: [], ...(role === 'COMPANY_ADMIN' ? { journey: journey() } : {}) };
    else data = { companyId, items: [], page: 1, pageSize: 25, hasNext: false };
    res.end(JSON.stringify({ success: true, data }));
  });
  await new Promise<void>(resolve => backend.listen(3101,'127.0.0.1',resolve));
});
test.afterAll(async () => { backend.closeAllConnections(); await new Promise<void>(resolve => backend.close(() => resolve())); });
test.beforeEach(async ({ context }) => {
  activationOrigin = 'https://app.fleetora.test';
  role = 'COMPANY_ADMIN'; delivery = 'MANUAL'; issued = false; revoked = false; readsFail = false; writes = [];
  activationStatus = 'ACTIVE'; merchantActive = true;
  await context.addCookies([{ name: 'fleetora_access', value: 'isolated-invitation-fixture', url: 'http://localhost:3100', httpOnly: true }]);
});

const access = `/app/merchants/${merchantId}?tab=access`;
test('company owner invitation shows a manual activation secret once and revokes pending access', async ({ page, context }) => {
  const runtimeErrors: string[] = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await page.goto(access);
  const panel = page.getByRole('region', { name: 'Merchant app access' });
  await panel.getByLabel('Owner email', { exact: true }).fill('owner@example.com');
  await panel.getByRole('button', { name: 'Create owner invitation', exact: true }).click();
  await expect(panel.getByLabel('Activation link', { exact: true })).toHaveValue(`https://app.fleetora.test/merchant/activate#token=${token}`);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await panel.getByRole('button', { name: 'Copy link', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://app.fleetora.test/merchant/activate#token=${token}`);
  await expect(panel.getByText(/Email not sent\. Copy the link instead/)).toBeVisible();
  await expect(panel.getByLabel('Activation token', { exact: true })).toHaveValue(token);
  await panel.getByRole('button', { name: 'Dismiss invitation secret', exact: true }).click();
  await expect(panel.getByLabel('Activation token', { exact: true })).toHaveCount(0);
  // OD-50: an open invitation replaces the create form with Resend and Revoke only.
  await expect(panel.getByLabel('Owner email', { exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(panel.getByText('Invitation revoked.', { exact: true })).toBeVisible();
  await expect(panel.getByText('Owner · Revoked', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Revoke', exact: true })).toHaveCount(0);
  await expect(panel.getByLabel('Owner email', { exact: true })).toBeVisible();
  expect(writes).toEqual([{ method: 'POST', body: { email: 'owner@example.com', role: 'OWNER' } }, { method: 'DELETE', body: null }]);
  expect(runtimeErrors).toEqual([]);
});

test('development merchant invitations retain HTTP loopback activation links', async ({ page }) => {
  activationOrigin = 'http://localhost:3100';
  await page.goto(access);
  const panel = page.getByRole('region', { name: 'Merchant app access' });
  await panel.getByLabel('Owner email', { exact: true }).fill('owner@example.com');
  await panel.getByRole('button', { name: 'Create owner invitation', exact: true }).click();
  await expect(panel.getByLabel('Activation link', { exact: true })).toHaveValue(`${activationOrigin}/merchant/activate#token=${token}`);
});
test('Arabic invitation workflow remains labeled and usable on a narrow screen', async ({ page, context }) => {
  await context.addCookies([{ name: 'fleetora_locale', value: 'ar', url: 'http://localhost:3100' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(access);
  const panel = page.getByRole('region', { name: 'الوصول إلى تطبيق التاجر' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('البريد الإلكتروني للمالك', { exact: true }).fill('owner@example.com');
  await panel.getByRole('button', { name: 'إنشاء دعوة المالك', exact: true }).click();
  await expect(panel.getByLabel('رابط التفعيل', { exact: true })).toHaveValue(`https://app.fleetora.test/merchant/activate#token=${token}`);
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  const width = await panel.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
  expect(width.scroll).toBeLessThanOrEqual(width.client + 1);
});

test('loading failures stay distinct from an empty invitation list and the page Refresh retries', async ({ page }) => {
  readsFail = true;
  await page.goto(access);
  const panel = page.getByRole('region', { name: 'Merchant app access' });
  await expect(panel.getByRole('alert')).toContainText('Invitations could not be loaded');
  await expect(panel.getByLabel('Owner email', { exact: true })).toHaveCount(0);
  readsFail = false;
  // One Refresh per page (UI-00); the section has none of its own.
  await expect(page.getByRole('button', { name: /^Refresh/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Merchant app access' }).getByLabel('Owner email', { exact: true })).toBeVisible();
});

test('accountants do not receive invitation administration controls', async ({ page }) => {
  role = 'ACCOUNTANT';
  await page.goto(access);
  await expect(page.getByRole('heading', { name: /^Fixture business merchant/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Access & invitation', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Merchant app access' })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('emailed owner invitation says so and keeps the link and token fallback', async ({ page }) => {
  delivery = 'EMAIL';
  await page.goto(access);
  const panel = page.getByRole('region', { name: 'Merchant app access' });
  await panel.getByLabel('Owner email', { exact: true }).fill('owner@example.com');
  await panel.getByRole('button', { name: 'Create owner invitation', exact: true }).click();
  await expect(panel.getByText(/^Invitation emailed\./)).toBeVisible();
  await expect(panel.getByLabel('Activation token', { exact: true })).toHaveValue(token);
});

for (const locale of ['en', 'ar'] as const) {
  const header = (page: Page) => page.getByRole('heading', { level: 2, name: /^Fixture business merchant/ });
  test(`activation UX: a pending merchant shows one status in the header in ${locale}`, async ({ page, context }) => {
    activationStatus = 'PENDING';
    await context.addCookies([{ name: 'fleetora_locale', value: locale, url: 'http://localhost:3100' }]);
    await page.goto(`/app/merchants/${merchantId}`);
    await expect(header(page)).toContainText(locale === 'en' ? 'Pending activation' : 'بانتظار التفعيل');
    await expect(page.getByText(locale === 'en' ? 'Pending activation' : 'بانتظار التفعيل', { exact: true })).toHaveCount(1);
  });
  test(`activation UX: active and paused labels follow the merchant state in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: 'fleetora_locale', value: locale, url: 'http://localhost:3100' }]);
    await page.goto(`/app/merchants/${merchantId}`);
    await expect(header(page)).toContainText(locale === 'en' ? 'Active' : 'نشط');
    merchantActive = false;
    await page.reload();
    await expect(header(page)).toContainText(locale === 'en' ? 'Paused' : 'موقوف مؤقتًا');
    await expect(header(page)).not.toContainText(locale === 'en' ? 'Active' : 'نشط');
  });
}
