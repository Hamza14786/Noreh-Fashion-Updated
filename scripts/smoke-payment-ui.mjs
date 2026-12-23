import { randomUUID } from 'node:crypto';
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { Pool } from 'pg';
import sharp from 'sharp';

const base = (process.env.BASE_URL || 'http://localhost:3101').replace(/\/$/, '');
const databaseUrl = process.env.DATABASE_URL;
const uploadDir = process.env.UPLOAD_DIR;
const runId = randomUUID();
const emails = ['cod','easypaisa','jazzcash'].map(method => `payment-ui-${method}-${runId}@example.test`);
if (process.env.ALLOW_DESTRUCTIVE_SMOKE !== 'YES') throw new Error('Set ALLOW_DESTRUCTIVE_SMOKE=YES only for the isolated local smoke database.');
if (!databaseUrl || !uploadDir || !path.isAbsolute(uploadDir) || !/noreh[-_]smoke[-_]uploads/i.test(uploadDir)) throw new Error('Use the isolated local smoke database and its dedicated upload directory.');
const parsed = new URL(databaseUrl);
if (!['localhost','127.0.0.1','[::1]'].includes(parsed.hostname) || decodeURIComponent(parsed.pathname.slice(1)).toLowerCase() !== 'noreh_smoke_test') throw new Error('Refusing database use outside local noreh_smoke_test.');
if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) throw new Error('Test administrator credentials are required.');

const pool = new Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const productId = 'p1';
let browser;
let fixtureReady = false;

try {
  const baseline = await pool.query("SELECT (SELECT count(*)::int FROM products) products,(SELECT count(*)::int FROM orders) orders,(SELECT value FROM app_metadata WHERE key='catalog-seed-v1') seed");
  assert(baseline.rows[0].products === 20 && baseline.rows[0].orders === 0 && baseline.rows[0].seed === 'complete', 'Smoke database is not at the clean 20-product, zero-order baseline.');
  fixtureReady = true;
  browser = await chromium.launch({ headless: true, executablePath: process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const adminPage = await context.newPage();
  adminPage.setDefaultTimeout(12000);
  await adminPage.goto(`${base}/admin/`);
  await adminPage.getByLabel('Email').fill(process.env.ADMIN_EMAIL);
  await adminPage.getByLabel('Password').fill(process.env.ADMIN_PASSWORD);
  await adminPage.getByRole('button', { name: 'Sign in' }).click();
  await adminPage.getByRole('heading', { name: 'Overview' }).waitFor();

  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#735644' } }).png().toBuffer();
  const submitCheckout = async (method, email, tx) => {
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('me-cart', JSON.stringify([{ productId:'p1',name:'Embroidered Lawn Suit - Maroon',slug:'embroidered-lawn-suit-maroon',price:4500,image:'/products/suit-01.jpg',size:'S',color:'Maroon',quantity:1,stock:10 }])));
    await page.goto(`${base}/checkout/`);
    await page.getByText('Payment Method', { exact: true }).waitFor();
    if (method !== 'cod') {
      await page.getByLabel(method === 'easypaisa' ? /EasyPaisa/ : /JazzCash/).check();
      assert(await page.getByText('03335862116', { exact: true }).count() === 1, `${method} did not show the required receiving number.`);
      assert(await page.getByText(/Transfer exactly Rs\./).count() === 1, `${method} did not show the calculated order total.`);
      await page.getByLabel('Transaction ID').fill(tx);
      await page.getByLabel('Sender phone number').fill('03330001111');
      await page.getByLabel('Payment date and time').fill(new Date(Date.now() - 60_000).toISOString().slice(0,16));
      const amount = await page.getByLabel('Transfer amount (PKR)').inputValue();
      assert(Number(amount) > 0, `${method} order total was not populated.`);
      await page.getByLabel('Payment screenshot (JPG/PNG, maximum 2 MB)').setInputFiles({ name:'transfer-proof.png', mimeType:'image/png', buffer:png });
    }
    await page.getByLabel('Full Name').fill(`Payment UI ${method}`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Phone', { exact: true }).fill('03330001111');
    await page.getByLabel('Street Address').fill('1 Test Road');
    await page.getByLabel('City').fill('Lahore');
    await page.getByLabel('Postal Code').fill('54000');
    await page.getByRole('button', { name: /Place Order/ }).click();
    await page.getByRole('heading', { name: 'Order Confirmed' }).waitFor();
    const text = await page.locator('body').innerText();
    const orderNumber = text.match(/NR-[A-Z0-9-]+/)?.[0];
    assert(orderNumber, `${method} checkout did not show its order number.`);
    await page.close();
    return orderNumber;
  };

  const codOrder = await submitCheckout('cod', emails[0]);
  const easyOrder = await submitCheckout('easypaisa', emails[1], `UI-EASY-${runId}`);
  const jazzOrder = await submitCheckout('jazzcash', emails[2], `UI-JAZZ-${runId}`);

  await adminPage.getByRole('button', { name: 'Payment Settings' }).click();
  await adminPage.getByRole('heading', { name: 'Payment Settings' }).first().waitFor();
  assert(await adminPage.getByLabel('Receiving account number').count() === 2, 'Admin Payment Settings does not show both wallet numbers.');
  for (const input of await adminPage.getByLabel('Receiving account number').all()) assert(await input.inputValue() === '03335862116', 'Wallet setting does not default to 03335862116.');

  const openOrder = async orderNumber => {
    await adminPage.getByRole('button', { name: 'Refresh' }).click();
    await adminPage.getByRole('button', { name: 'Orders', exact: true }).click();
    await adminPage.getByLabel('Filter by payment status').selectOption('all');
    await adminPage.getByLabel('Search orders').fill(orderNumber);
    await adminPage.getByRole('button', { name: orderNumber, exact: true }).waitFor();
    await adminPage.getByRole('button', { name: /View details/ }).click();
    const dialog = adminPage.getByRole('dialog');
    await dialog.waitFor();
    return dialog;
  };
  const codDetails = await openOrder(codOrder);
  const codDetailsText = await codDetails.innerText();
  assert(codDetailsText.toLowerCase().includes('payment status: unpaid'), `COD payment status was not preserved independently: ${codDetailsText}`);
  await codDetails.getByRole('button', { name: 'Done' }).click();

  const easyDetails = await openOrder(easyOrder);
  for (const value of [`UI-EASY-${runId}`,'03330001111','Amount sent:']) assert((await easyDetails.innerText()).includes(value), `Admin payment details omitted ${value}.`);
  assert(await easyDetails.getByRole('img', { name: 'Customer payment screenshot' }).count() === 1, 'Admin payment screenshot was not rendered.');
  await easyDetails.getByRole('button', { name: 'Verify payment' }).click();
  await adminPage.getByLabel('Filter by payment status').selectOption('verified');
  await adminPage.getByLabel('Search orders').fill(easyOrder);
  await adminPage.getByRole('button', { name: easyOrder, exact: true }).waitFor();

  const jazzDetails = await openOrder(jazzOrder);
  assert((await jazzDetails.innerText()).includes(`UI-JAZZ-${runId}`), 'Admin details omitted the JazzCash transaction ID.');
  adminPage.once('dialog', dialog => dialog.accept('Transfer could not be confirmed'));
  await jazzDetails.getByRole('button', { name: 'Reject payment' }).click();
  const stored = await pool.query('SELECT o.status,p.method,p.status payment_status,p.rejection_reason FROM orders o JOIN order_payments p USING(order_number) WHERE o.order_number=ANY($1::text[]) ORDER BY p.method', [[codOrder,easyOrder,jazzOrder]]);
  assert(stored.rows.length === 3, 'Three browser checkout orders were not recorded.');
  const easy = stored.rows.find(row => row.method === 'easypaisa');
  const jazz = stored.rows.find(row => row.method === 'jazzcash');
  assert(easy?.payment_status === 'verified' && easy.status === 'pending', 'EasyPaisa verification changed the order status or failed to save.');
  assert(jazz?.payment_status === 'rejected' && jazz.status === 'pending' && jazz.rejection_reason === 'Transfer could not be confirmed', 'JazzCash rejection did not persist separately from the order status.');
  console.log('PASS: browser COD, EasyPaisa and JazzCash orders; screenshot upload and private admin display; verification/rejection; settings and payment/order status separation.');
} finally {
  await browser?.close().catch(() => undefined);
  if (fixtureReady) {
    const { rows } = await pool.query("SELECT o.order_number,o.items,p.screenshot_key FROM orders o LEFT JOIN order_payments p USING(order_number) WHERE o.customer->>'email'=ANY($1::text[])", [emails]);
    for (const row of rows) {
      for (const item of row.items || []) await pool.query('UPDATE products SET stock=stock+$2 WHERE id=$1', [item.productId,item.quantity]);
      if (row.screenshot_key && /^[0-9a-f-]{36}\.webp$/i.test(row.screenshot_key)) await unlink(path.join(uploadDir,'payment-proofs',row.screenshot_key)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    await pool.query("DELETE FROM orders WHERE customer->>'email'=ANY($1::text[])",[emails]);
    const final = await pool.query("SELECT (SELECT count(*)::int FROM orders WHERE customer->>'email'=ANY($1::text[])) orders,(SELECT count(*)::int FROM products) products",[emails]);
    assert(final.rows[0].orders === 0 && final.rows[0].products === 20, 'Browser payment test fixtures were not cleaned.');
  }
  await pool.end();
}
