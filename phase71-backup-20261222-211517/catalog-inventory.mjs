import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Client } from 'pg';

const root = process.cwd();
const require = createRequire(import.meta.url);
const ts = require('typescript');
const module = new (require('node:module'))(path.join(root, 'lib/products.ts'));
module.filename = path.join(root, 'lib/products.ts');
module.paths = require('node:module')._nodeModulePaths(path.dirname(module.filename));
module._compile(ts.transpileModule(await readFile(module.filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, module.filename);
const seedProducts = module.exports.products;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('The local DATABASE_URL is not set.');
const url = new URL(connectionString);
const databaseName = decodeURIComponent(url.pathname.slice(1));
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || databaseName !== 'noreh' || databaseName === 'noreh_smoke_test') {
  throw new Error('Refusing inventory: expected the local noreh database on loopback, never the smoke database.');
}

const uploadRoot = process.env.UPLOAD_DIR || path.join(root, '.data', 'uploads');
const pg = new Client({ connectionString, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
const products = [];
const uploads = [];
const missingReferences = [];
const invalidReferences = [];
const warnings = [];
const digest = async (filename) => createHash('sha256').update(await readFile(filename)).digest('hex');
const resolveImage = (value) => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\\') || value.split('/').includes('..')) return null;
  if (value.startsWith('/products/')) return path.join(root, 'public', value.slice(1));
  if (value.startsWith('/uploads/')) return path.join(uploadRoot, value.slice('/uploads/'.length));
  return null;
};

await pg.connect();
try {
  await pg.query('BEGIN READ ONLY');
  const identity = (await pg.query('SELECT version() AS version,current_database() AS database,current_user AS role,inet_server_addr() AS host,inet_server_port() AS port')).rows[0];
  const table = await pg.query("SELECT to_regclass('public.products') AS products,to_regclass('public.orders') AS orders");
  if (!table.rows[0].products) {
    warnings.push('The local noreh database has no public.products table.');
  } else {
    const result = await pg.query('SELECT id,name,slug,category,collection,sku,price,sale_price,stock,images FROM public.products ORDER BY slug');
    products.push(...result.rows);
  }
  const orderRecords = table.rows[0].orders
    ? (await pg.query(`SELECT status,created_at,
        (lower(coalesce(customer->>'email','')) LIKE '%@example.test' OR order_number ~* '(smoke|test|admin-ui)' OR
         EXISTS (SELECT 1 FROM jsonb_array_elements(items) AS item WHERE item->>'sku' ~* '^(smoke|admin-ui|test)[-_]')) AS test_marker
        FROM public.orders ORDER BY created_at`)).rows
    : [];
  const orderCounts = [...orderRecords.reduce((counts, order) => counts.set(order.status, (counts.get(order.status) || 0) + 1), new Map())]
    .map(([status, count]) => ({ status, count }));
  await pg.query('ROLLBACK');

  const duplicates = (key) => {
    const groups = new Map();
    for (const product of products) {
      const value = product[key];
      if (value === null || value === undefined || String(value).trim() === '') continue;
      const norm = String(value).trim().toLowerCase();
      groups.set(norm, [...(groups.get(norm) || []), String(product.id)]);
    }
    return [...groups].filter(([, ids]) => ids.length > 1).map(([value, ids]) => ({ value, productIds: ids }));
  };

  for (const product of products) {
    if (!Array.isArray(product.images)) {
      invalidReferences.push({ productId: product.id, slug: product.slug, value: product.images, reason: 'images is not an array' });
      product.images = [];
      continue;
    }
    for (const value of product.images) {
      const filename = resolveImage(value);
      if (!filename) {
        invalidReferences.push({ productId: product.id, slug: product.slug, value, reason: 'unsupported or unsafe local path' });
        continue;
      }
      try {
        const info = await lstat(filename);
        if (!info.isFile()) throw new Error('not a regular file');
        product.imageChecksums ??= [];
        product.imageChecksums.push({ path: value, sha256: await digest(filename) });
      } catch (error) {
        missingReferences.push({ productId: product.id, slug: product.slug, value, reason: error.code || error.message });
      }
    }
  }

  const referencedUploadNames = new Set(products.flatMap((product) => Array.isArray(product.images)
    ? product.images.filter((image) => typeof image === 'string' && image.startsWith('/uploads/')).map((image) => image.slice('/uploads/'.length))
    : []));
  try {
    for (const name of await readdir(uploadRoot)) {
      const filename = path.join(uploadRoot, name);
      try {
        const info = await lstat(filename);
        if (info.isFile()) uploads.push({ name, sizeBytes: info.size, sha256: await digest(filename), referencedByProduct: referencedUploadNames.has(name) });
        else warnings.push(`Skipped non-regular upload entry: ${name}`);
      } catch (error) { warnings.push(`Could not inspect upload entry ${name}: ${error.message}`); }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') warnings.push(`Could not list upload directory: ${error.message}`);
  }

  const seedBySlug = new Map(seedProducts.map((item) => [item.slug.toLowerCase(), item]));
  const dbBySlug = new Map(products.map((item) => [String(item.slug).toLowerCase(), item]));
  const differences = {
    bundledSeedCount: seedProducts.length,
    databaseOnly: products.filter((item) => !seedBySlug.has(String(item.slug).toLowerCase())).map((item) => item.slug),
    seedOnly: seedProducts.filter((item) => !dbBySlug.has(item.slug.toLowerCase())).map((item) => item.slug),
    fieldDifferencesBySlug: [],
  };
  for (const seed of seedProducts) {
    const row = dbBySlug.get(seed.slug.toLowerCase());
    if (!row) continue;
    const fields = {};
    for (const [seedField, dbField] of [['id','id'],['name','name'],['category','category'],['collection','collection'],['sku','sku'],['price','price'],['salePrice','sale_price'],['stock','stock']]) {
      const a = seed[seedField] ?? null;
      const b = row[dbField] ?? null;
      if (String(a) !== String(b)) fields[seedField] = { seed: a, database: b };
    }
    if (Object.keys(fields).length) differences.fieldDifferencesBySlug.push({ slug: seed.slug, fields });
  }

  const report = {
    createdAt: new Date().toISOString(),
    safety: 'Read-only transaction on local loopback database noreh. No customer/order payloads included.',
    database: identity,
    productCount: products.length,
    uniqueProductIds: new Set(products.map((item) => String(item.id))).size,
    duplicateIds: duplicates('id'),
    duplicateSlugs: duplicates('slug'),
    duplicateSkus: duplicates('sku'),
    products,
    referencedImages: products.flatMap((product) => (product.imageChecksums || []).map((item) => ({ productId: product.id, slug: product.slug, ...item }))),
    missingImageReferences: missingReferences,
    invalidImageReferences: invalidReferences,
    uploadDirectory: uploadRoot,
    discoveredUploadFiles: uploads,
    uploadFileCount: uploads.length,
    unreferencedUploadFiles: uploads.filter((item) => !item.referencedByProduct).map((item) => item.name),
    orderCountsByStatus: orderCounts,
    localOrderCount: orderRecords.length,
    localTestOrders: orderRecords.filter((order) => order.test_marker).map(({ status, created_at }) => ({ status, createdAt: created_at })),
    unclassifiedOrders: orderRecords.filter((order) => !order.test_marker).map(({ status, created_at }) => ({ status, createdAt: created_at })),
    bundledSeedComparison: differences,
    warnings,
  };
  const output = path.join(root, 'PHASE71_CATALOG_INVENTORY.json');
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'w' });
  console.log(JSON.stringify({ output, database: identity, productCount: report.productCount, uniqueProductIds: report.uniqueProductIds, duplicateIds: report.duplicateIds.length, duplicateSlugs: report.duplicateSlugs.length, duplicateSkus: report.duplicateSkus.length, missingImageReferences: missingReferences.length, invalidImageReferences: invalidReferences.length, uploadFileCount: uploads.length, unreferencedUploadFiles: report.unreferencedUploadFiles.length, localOrderCount: report.localOrderCount, localTestOrders: report.localTestOrders.length, unclassifiedOrders: report.unclassifiedOrders.length, seedOnly: differences.seedOnly.length, databaseOnly: differences.databaseOnly.length, fieldDifferences: differences.fieldDifferencesBySlug.length, warnings }, null, 2));
} finally {
  await pg.end();
}
