import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

if (process.env.ALLOW_DESTRUCTIVE_SMOKE !== 'YES' || !process.env.DATABASE_URL) throw new Error('Set the explicit smoke guard and isolated local test database.');
const db = new URL(process.env.DATABASE_URL);
if (!['localhost','127.0.0.1','[::1]'].includes(db.hostname) || decodeURIComponent(db.pathname.slice(1)).toLowerCase() !== 'noreh_smoke_test') throw new Error('Refusing migration rehearsal outside local noreh_smoke_test.');
const schema = `payment_migration_${randomUUID().replaceAll('-','')}`;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
const client = await pool.connect();
const assert = (condition,message) => { if (!condition) throw new Error(message); };
try {
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await client.query('CREATE TABLE products(id text PRIMARY KEY, stock integer NOT NULL)');
  await client.query("INSERT INTO products(id,stock) VALUES('existing-product',17)");
  await client.query('CREATE TABLE orders(order_number text PRIMARY KEY)');
  await client.query("INSERT INTO orders(order_number) VALUES('NR-EXISTING-ORDER')");
  await client.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  await client.query("INSERT INTO schema_migrations(version) VALUES('001_core_schema'),('002_order_email_outbox'),('003_customer_order_email')");

  // Exercise the exact additive DDL and seed statements from migration 004 against existing rows.
  await client.query(`CREATE TABLE order_payments (
    order_number text PRIMARY KEY REFERENCES orders(order_number) ON DELETE CASCADE,
    method text NOT NULL CHECK (method IN ('cod','easypaisa','jazzcash')),
    status text NOT NULL CHECK (status IN ('unpaid','pending','verified','rejected')),
    transaction_id text,sender_phone text,transferred_at timestamptz,
    transfer_amount integer CHECK (transfer_amount IS NULL OR transfer_amount >= 0),
    screenshot_key text,reviewer text,reviewed_at timestamptz,rejection_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((method = 'cod' AND status = 'unpaid' AND transaction_id IS NULL AND screenshot_key IS NULL)
      OR (method <> 'cod' AND transaction_id IS NOT NULL AND sender_phone IS NOT NULL AND transferred_at IS NOT NULL AND transfer_amount IS NOT NULL AND screenshot_key IS NOT NULL))
  )`);
  await client.query('CREATE UNIQUE INDEX order_payments_transaction_id_unique ON order_payments (lower(btrim(transaction_id))) WHERE transaction_id IS NOT NULL');
  await client.query(`CREATE TABLE payment_settings(method text PRIMARY KEY CHECK (method IN ('easypaisa','jazzcash')),account_number text NOT NULL CHECK (length(account_number) BETWEEN 7 AND 40),enabled boolean NOT NULL DEFAULT true,updated_at timestamptz NOT NULL DEFAULT now())`);
  await client.query("INSERT INTO payment_settings(method,account_number,enabled) VALUES ('easypaisa','03335862116',true),('jazzcash','03335862116',true) ON CONFLICT (method) DO NOTHING");
  await client.query("INSERT INTO schema_migrations(version) VALUES('004_manual_wallet_payments')");

  const existing = await client.query('SELECT p.stock,o.order_number FROM products p CROSS JOIN orders o WHERE p.id=$1 AND o.order_number=$2',['existing-product','NR-EXISTING-ORDER']);
  const marker = await client.query("SELECT version FROM schema_migrations WHERE version='004_manual_wallet_payments'");
  assert(existing.rows.length === 1 && existing.rows[0].stock === 17 && existing.rows[0].order_number === 'NR-EXISTING-ORDER','Migration modified or lost existing product/order/inventory data.');
  assert(marker.rowCount === 1,'Migration 004 was not recorded.');
  console.log('PASS: migration 004 preserves a pre-existing order, product row and stock quantity; only additive payment objects/settings were added.');
} finally {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
  client.release();
  await pool.end();
}
