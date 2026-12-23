import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { initializeDatabase, pool } from '@/lib/server/db';
import { isAdminRequest } from '@/lib/server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ orderNumber: string }> }) {
  if (!isAdminRequest(req)) return new Response('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const { orderNumber } = await params;
  if (!/^NR-[A-Z0-9-]{8,80}$/.test(orderNumber)) return new Response('Not found', { status: 404 });
  try {
    await initializeDatabase();
    const { rows } = await pool.query('SELECT screenshot_key FROM order_payments WHERE order_number=$1', [orderNumber]);
    const key = rows[0]?.screenshot_key;
    if (!key || !/^[0-9a-f-]{36}\.webp$/i.test(key)) return new Response('Not found', { status: 404 });
    const directory = path.join(process.env.UPLOAD_DIR || path.join(process.cwd(),'.data','uploads'), 'payment-proofs');
    const image = await readFile(path.join(directory,key));
    return new Response(image, { headers: { 'Content-Type':'image/webp','Content-Length':String(image.byteLength),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox" } });
  } catch { return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } }); }
}
