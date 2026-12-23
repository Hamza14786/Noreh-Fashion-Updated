import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { Pool } from 'pg';
import sharp from 'sharp';
import { SMTPServer } from 'smtp-server';

const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const runId = randomUUID();
const sku = `ADMIN-UI-${runId}`;
const customerEmail = `admin-ui-${runId}@example.test`;
const databaseUrl = process.env.DATABASE_URL;
const uploadDir = process.env.UPLOAD_DIR;
const smtpPort = Number(process.env.SMTP_PORT || 2526);
const receivedEmails = [];
const smtpServer = new SMTPServer({
  authOptional: true,
  hideSTARTTLS: true,
  closeTimeout: 500,
  disabledCommands: ['AUTH'],
  onData(stream, _session, callback) {
    const chunks = [];
    stream.on('data', chunk => chunks.push(Buffer.from(chunk)));
    stream.on('end', () => { receivedEmails.push(Buffer.concat(chunks).toString('utf8')); callback(); });
  },
});

if (process.env.ALLOW_DESTRUCTIVE_SMOKE !== 'YES') throw new Error('Refusing to run without ALLOW_DESTRUCTIVE_SMOKE=YES. Use only the isolated smoke database.');
if (!databaseUrl || !process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) throw new Error('Set test-only DATABASE_URL and admin credentials.');
if (!uploadDir || !path.isAbsolute(uploadDir) || !/noreh[-_]smoke[-_]uploads/i.test(uploadDir)) throw new Error('UPLOAD_DIR must be a dedicated absolute noreh-smoke-uploads path.');
const dbUrl = new URL(databaseUrl);
const databaseName = decodeURIComponent(dbUrl.pathname.replace(/^\//, ''));
if (!['localhost', '127.0.0.1', '[::1]'].includes(dbUrl.hostname) || databaseName.toLowerCase() !== 'noreh_smoke_test') {
  throw new Error('Refusing database access: only a loopback noreh_smoke_test database is allowed.');
}

const pool = new Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
const initialUploads = new Set(await readdir(uploadDir).catch(() => []));
let productId;
let cleanupAllowed = false;
let smtpStarted = false;
let browser;
let stage = 'database baseline';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const waitFor = async (predicate, message, timeout = 10000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message);
};

try {
  const before = await pool.query(`SELECT to_regclass('public.products') products,to_regclass('public.orders') orders,to_regclass('public.app_metadata') metadata`);
  const schema = before.rows[0];
  if (!schema.products && !schema.orders && !schema.metadata) cleanupAllowed = true;
  else {
    assert(schema.products && schema.orders && schema.metadata, 'Smoke DB is partially initialized. Use a fresh isolated noreh_smoke_test database.');
    const baseline = await pool.query("SELECT (SELECT count(*)::int FROM products) products,(SELECT count(*)::int FROM orders) orders,(SELECT value FROM app_metadata WHERE key='catalog-seed-v1') seed");
    assert(baseline.rows[0].products === 20 && baseline.rows[0].orders === 0 && baseline.rows[0].seed === 'complete', 'Smoke DB is not at the clean 20 product / zero order baseline.');
    cleanupAllowed = true;
  }
  await new Promise((resolve, reject) => smtpServer.listen(smtpPort, '127.0.0.1', error => error ? reject(error) : resolve()));
  smtpStarted = true;

  stage = 'launching browser';
  const executablePath = process.env.EDGE_PATH || [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].find(candidate => existsSync(candidate));
  if (!executablePath) throw new Error('Install Microsoft Edge or Chrome, or set EDGE_PATH to its executable.');
  browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const serverErrors = [];
  const httpErrors = [];
  const monitor = monitoredPage => {
    monitoredPage.on('pageerror', error => pageErrors.push(error.message));
    monitoredPage.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    monitoredPage.on('requestfailed', request => failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText || ''}`));
    monitoredPage.on('response', response => { if (response.status() >= 500) serverErrors.push(`${response.status()} ${response.url()}`); });
    monitoredPage.on('response', response => { if (response.status() >= 400) httpErrors.push({ status: response.status(), url: response.url() }); });
  };
  const assertBrowserClean = () => {
    const expectedSession401 = error => error.includes('401 (Unauthorized)');
    const expectedHttpError = error => error.status === 401 && new URL(error.url).pathname.replace(/\/$/, '') === '/api/admin/session';
    const unexpectedConsoleErrors = consoleErrors.filter(error => !expectedSession401(error));
    const unexpectedHttpErrors = httpErrors.filter(error => !expectedHttpError(error));
    assert(pageErrors.length === 0, `Browser reported runtime errors: ${pageErrors.join('; ')}`);
    assert(unexpectedConsoleErrors.length === 0, `Browser console errors: ${unexpectedConsoleErrors.join('; ')}`);
    assert(failedRequests.length === 0, `Browser network failures: ${failedRequests.join('; ')}`);
    assert(serverErrors.length === 0, `Browser server errors: ${serverErrors.join('; ')}`);
    assert(unexpectedHttpErrors.length === 0, `Unexpected HTTP error responses: ${unexpectedHttpErrors.map(error => `${error.status} ${error.url}`).join('; ')}`);
  };
  monitor(page);
  stage = 'admin sign-in';
  await page.goto(`${base}/admin`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(process.env.ADMIN_EMAIL);
  await page.getByLabel('Password').fill(process.env.ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor({ state: 'visible' });
  assert(await page.getByText('20', { exact: true }).count() > 0, 'Dashboard overview did not load product data.');

  stage = 'product create and image upload';
  await page.getByRole('button', { name: 'Products' }).click();
  await page.getByRole('button', { name: 'Add product' }).click();
  const name = `Noreh admin UI ${runId.slice(0, 8)}`;
  await page.getByLabel('Product name *').fill(name);
  await page.getByLabel('SKU *').fill(sku);
  await page.getByRole('textbox', { name: 'Collection' }).fill('the-edit');
  await page.getByLabel('Regular price (PKR) *').fill('2400');
  await page.getByLabel('Stock on hand *').fill('3');
  await page.getByLabel('New arrival').check();
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#876b55' } }).png().toBuffer();
  await page.getByLabel('Choose images').setInputFiles({ name: 'admin-smoke.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('button', { name: 'Remove image 1' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.getByRole('table').getByText(name, { exact: true }).waitFor({ state: 'visible' });

  stage = 'storefront catalog synchronization';
  const storefrontFindings = [];
  const storefrontPage = await context.newPage();
  monitor(storefrontPage);
  const storefrontProduct = (await (await context.request.get(`${base}/api/admin/products/`)).json()).find(product => product.sku === sku);
  assert(storefrontProduct, 'Created admin product was not returned by the protected API.');
  const pageHasProduct = async route => {
    const responsePromise = storefrontPage.waitForResponse(response => response.url().includes('/api/products') && response.status() === 200);
    await storefrontPage.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' });
    await responsePromise;
    await storefrontPage.waitForTimeout(150);
    for (let attempt = 0; attempt < 10; attempt++) {
      if ((await storefrontPage.getByText(name, { exact: true }).count()) > 0) return true;
      const loadMore = storefrontPage.getByRole('button', { name: /Load More/ });
      if ((await loadMore.count()) === 0) return false;
      await loadMore.first().click();
    }
    return (await storefrontPage.getByText(name, { exact: true }).count()) > 0;
  };
  const shopHasProduct = await pageHasProduct('/shop/');
  const categoryHasProduct = await pageHasProduct('/category/lawn-suits/');
  const womenHasProduct = await pageHasProduct('/women/');
  const newArrivalsHaveProduct = await pageHasProduct('/new-arrivals/');
  const collectionHasProduct = await pageHasProduct('/collections/the-edit/');
  for (const [route, visible] of [['/shop/', shopHasProduct], ['/category/lawn-suits/', categoryHasProduct], ['/women/', womenHasProduct]]) {
    if (!visible) storefrontFindings.push(`Admin-created product missing from ${route}`);
  }
  if (!newArrivalsHaveProduct) storefrontFindings.push('New-arrival product missing from /new-arrivals/');
  if (!collectionHasProduct) storefrontFindings.push('Collection product missing from /collections/the-edit/');
  for (const route of ['/men/', '/kids/', '/best-sellers/', '/sale/']) {
    if (await pageHasProduct(route)) storefrontFindings.push(`Admin-created women product incorrectly appears on ${route}`);
  }
  const homepageHasProduct = await pageHasProduct('/');
  if (!homepageHasProduct) storefrontFindings.push('New-arrival product missing from homepage sections');
  const detail = await context.request.get(`${base}/products/${storefrontProduct.slug}/`);
  if (!detail.ok()) storefrontFindings.push(`Admin-created product detail route returned ${detail.status()}`);
  await storefrontPage.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await storefrontPage.waitForTimeout(500);
  await storefrontPage.getByRole('button', { name: 'Search' }).click();
  const searchInput = storefrontPage.getByPlaceholder('Search for products, categories, collections...');
  await searchInput.fill(name);
  await waitFor(async () => (await storefrontPage.getByText(name, { exact: true }).count()) > 0, 'Storefront search did not find the admin-created product.');
  await storefrontPage.getByRole('button', { name: 'Close search' }).click();

  stage = 'storefront cart and wishlist';
  await storefrontPage.goto(`${base}/products/${storefrontProduct.slug}/`, { waitUntil: 'domcontentloaded' });
  await storefrontPage.waitForTimeout(1000);
  await storefrontPage.getByRole('button', { name: 'Add to wishlist' }).first().click();
  await storefrontPage.waitForFunction(() => JSON.parse(localStorage.getItem('me-wishlist') || '[]').length === 1);
  await storefrontPage.getByRole('button', { name: 'S', exact: true }).click();
  await storefrontPage.getByRole('button', { name: /Add to Cart/ }).click();
  await storefrontPage.waitForFunction(() => JSON.parse(localStorage.getItem('me-cart') || '[]').length === 1);
  await storefrontPage.goto(`${base}/wishlist/`, { waitUntil: 'domcontentloaded' });
  await storefrontPage.getByText(name, { exact: true }).waitFor({ state: 'visible' });
  await storefrontPage.goto(`${base}/cart/`, { waitUntil: 'domcontentloaded' });
  await storefrontPage.getByText(name, { exact: true }).waitFor({ state: 'visible' });
  await storefrontPage.close();
  assert(storefrontFindings.length === 0, `Storefront synchronization failed: ${JSON.stringify(storefrontFindings)}`);

  stage = 'product edit and inventory';
  let row = page.locator('tr').filter({ hasText: sku });
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Product name *').fill(`${name} updated`);
  await page.getByLabel('Regular price (PKR) *').fill('2600');
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.getByRole('table').getByText(`${name} updated`, { exact: true }).waitFor({ state: 'visible' });
  const updatedPublicProducts = await (await context.request.get(`${base}/api/products`)).json();
  const updatedPublicProduct = updatedPublicProducts.find(product => product.sku === sku);
  assert(updatedPublicProduct?.name === `${name} updated` && updatedPublicProduct.price === 2600, 'Storefront API did not reflect the edited product name and price.');

  row = page.locator('tr').filter({ hasText: sku });
  await row.getByLabel(`Stock for ${name} updated`).fill('7');
  await row.getByRole('button', { name: 'Save', exact: true }).click();
  await waitFor(async () => (await row.getByLabel(`Stock for ${name} updated`).inputValue()) === '7', 'Inventory value did not refresh after saving.');
  const stockedPublicProducts = await (await context.request.get(`${base}/api/products`)).json();
  assert(stockedPublicProducts.find(product => product.sku === sku)?.stock === 7, 'Storefront API did not reflect the updated stock.');

  stage = 'creating and managing a test order';
  const catalogResponse = await context.request.get(`${base}/api/admin/products`);
  assert(catalogResponse.ok(), 'Could not read the created product through the admin API.');
  const createdProduct = (await catalogResponse.json()).find(product => product.sku === sku);
  assert(createdProduct && createdProduct.images.length === 1, 'Product image or product record was not saved.');
  productId = createdProduct.id;
  const checkout = await context.request.post(`${base}/api/checkout`, { data: {
    idempotencyKey: randomUUID(),
    customer: { name: 'Admin UI Test Customer', email: customerEmail, phone: '+923000000001' },
    shipping: { address: '1 Test Road', city: 'Lahore', postal: '54000', country: 'Pakistan' },
    deliveryMethod: 'standard', paymentMethod: 'cod',
    items: [{ productId, quantity: 1, expectedUnitPrice: createdProduct.price, size: 'S', color: '' }],
  } });
  assert(checkout.status() === 201, `Checkout fixture failed (${checkout.status()}): ${await checkout.text()}`);
  const order = await checkout.json();
  await waitFor(() => receivedEmails.some(message => message.includes(order.orderNumber) && message.includes(customerEmail)), 'Customer order confirmation email was not delivered through the capture SMTP server.');
  const confirmationMessage = receivedEmails.find(message => message.includes(order.orderNumber) && message.includes(customerEmail));
  assert(confirmationMessage && confirmationMessage.includes('1 Test Road') && confirmationMessage.includes('Cash on Delivery'), 'Customer confirmation did not include delivery details and payment method.');

  stage = 'order details, status, and notification';
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('button', { name: 'Orders' }).click();
  const orderRow = page.getByRole('row').filter({ hasText: order.orderNumber });
  await orderRow.waitFor({ state: 'visible' });
  await orderRow.getByRole('button', { name: 'View details' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Admin UI Test Customer', { exact: true }).waitFor({ state: 'visible' });
  await dialog.getByText(name + ' updated', { exact: true }).waitFor({ state: 'visible' });
  await dialog.getByLabel(`Status for order ${order.orderNumber}`).selectOption('processing');
  await waitFor(async () => await dialog.getByLabel(`Status for order ${order.orderNumber}`).inputValue() === 'processing', 'Order status did not update.');
  await dialog.getByRole('button', { name: 'Retry email' }).click();
  await page.getByRole('status').filter({ hasText: 'Notification for' }).waitFor({ state: 'visible' });
  await dialog.getByLabel(`Status for order ${order.orderNumber}`).selectOption('cancelled');
  await waitFor(async () => await dialog.getByLabel(`Status for order ${order.orderNumber}`).inputValue() === 'cancelled', 'Order cancellation did not update.');
  await dialog.getByRole('button', { name: 'Done' }).click();

  stage = 'product deletion and mobile navigation';
  await page.getByRole('button', { name: 'Products' }).click();
  row = page.locator('tr').filter({ hasText: sku });
  await waitFor(async () => (await row.getByLabel(`Stock for ${name} updated`).inputValue()) === '7', 'Cancelled order did not restore stock in the dashboard.');
  page.once('dialog', dialogPrompt => dialogPrompt.accept());
  await row.getByRole('button', { name: `Delete ${name} updated` }).click();
  await page.getByRole('status').filter({ hasText: 'Product deleted' }).waitFor({ state: 'visible' });
  const removed = await context.request.get(`${base}/api/admin/products`);
  assert(!(await removed.json()).some(product => product.sku === sku), 'Deleted product is still present in the API.');
  const publicAfterDelete = await context.request.get(`${base}/api/products`);
  assert(!(await publicAfterDelete.json()).some(product => product.sku === sku), 'Deleted product is still present in the storefront catalog.');
  const deletedDetail = await context.request.get(`${base}/products/${createdProduct.slug}/`);
  assert(deletedDetail.status() === 404, `Deleted product detail route returned ${deletedDetail.status()}.`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Orders' }).click();
  await page.getByRole('heading', { name: 'Orders' }).first().waitFor({ state: 'visible' });
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Payment Settings' }).click();
  await page.getByRole('heading', { name: 'Payment Settings' }).first().waitFor({ state: 'visible' });
  assert(await page.getByLabel('Receiving account number').count() === 2, 'Admin payment settings do not show both wallet account numbers.');
  assertBrowserClean();

  stage = 'storefront checkout payment options';
  const checkoutPage = await context.newPage();
  monitor(checkoutPage);
  await checkoutPage.addInitScript(cart => localStorage.setItem('me-cart', JSON.stringify(cart)), [{
    productId: 'p1', name: 'Embroidered Lawn Suit - Maroon', slug: 'embroidered-lawn-suit-maroon',
    price: 4500, image: '/products/suit-01.jpg', size: 'Unstitched', color: 'Maroon', quantity: 1, stock: 10,
  }]);
  await checkoutPage.goto(`${base}/checkout`, { waitUntil: 'domcontentloaded' });
  await checkoutPage.getByText('Payment Method', { exact: true }).waitFor({ state: 'visible' });
  assert(await checkoutPage.getByText('Cash on Delivery', { exact: true }).count() === 1, 'Checkout does not display COD.');
  assert(await checkoutPage.getByText('EasyPaisa', { exact: true }).count() === 1 && await checkoutPage.getByText('JazzCash', { exact: true }).count() === 1, 'Checkout does not display both enabled wallet methods.');
  await checkoutPage.getByLabel('EasyPaisa', { exact: false }).check();
  assert(await checkoutPage.getByText('03335862116', { exact: true }).count() === 1, 'Wallet receiving number is missing.');
  assert(await checkoutPage.getByRole('button', { name: 'Copy number' }).count() === 1, 'Wallet copy-number action is missing.');
  for (const label of ['Transaction ID', 'Sender phone number', 'Payment date and time', 'Transfer amount (PKR)', 'Payment screenshot (JPG/PNG, maximum 2 MB)']) {
    assert(await checkoutPage.getByLabel(label).count() === 1, `Wallet checkout is missing ${label}.`);
  }
  assert(await checkoutPage.getByText(/Transfer exactly PKR/).count() === 1, 'Checkout does not show the actual order total in payment instructions.');
  await checkoutPage.close();
  stage = 'admin logout';
  const logout = await context.request.post(`${base}/api/admin/logout/`);
  assert(logout.ok(), `Admin logout failed (${logout.status()}).`);
  const clearedCookie = (logout.headers()['set-cookie'] || '').split(';')[0];
  const loggedOutSession = await context.request.get(`${base}/api/admin/session/`, { headers: { cookie: clearedCookie } });
  assert(loggedOutSession.status() === 401, 'Admin session remained authenticated after logout.');
  assertBrowserClean();
  console.log('PASS: admin sign-in/logout, overview, product create/edit/image upload, inventory, order details/status/cancellation, notification retry, payment settings UI, product deletion, mobile navigation, COD and wallet checkout fields, and browser diagnostics.');
} catch (error) {
  console.error(`Admin UI smoke failed during ${stage}.`, error);
  throw error;
} finally {
  await browser?.close().catch(() => undefined);
  if (cleanupAllowed) {
    const schema = await pool.query("SELECT to_regclass('public.orders') orders,to_regclass('public.products') products");
    if (schema.rows[0].orders && schema.rows[0].products) {
      await pool.query("DELETE FROM orders WHERE customer->>'email'=$1", [customerEmail]);
      await pool.query('DELETE FROM products WHERE sku=$1', [sku]);
      const remaining = await pool.query("SELECT (SELECT count(*)::int FROM orders WHERE customer->>'email'=$1) orders,(SELECT count(*)::int FROM products WHERE sku=$2) products", [customerEmail, sku]);
      if (remaining.rows[0].orders || remaining.rows[0].products) throw new Error('Admin UI smoke fixtures remain in the isolated database.');
    }
  }
  const finalUploads = await readdir(uploadDir).catch(() => []);
  for (const filename of finalUploads) {
    if (!initialUploads.has(filename) && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i.test(filename)) {
      await unlink(path.join(uploadDir, filename)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  await pool.end();
  if (smtpStarted) await new Promise(resolve => smtpServer.close(resolve));
}
