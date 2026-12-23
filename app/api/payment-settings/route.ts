import { initializeDatabase, pool } from '@/lib/server/db';
import { isAdminRequest, jsonError } from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await initializeDatabase();
    const { rows } = await pool.query('SELECT method,account_number,enabled FROM payment_settings ORDER BY method');
    return Response.json(rows);
  } catch { return jsonError('Payment options unavailable', 503); }
}

export async function PATCH(req: Request) {
  if (!isAdminRequest(req)) return jsonError('Unauthorized', 401);
  const body = await req.json().catch(() => null);
  if (!['easypaisa','jazzcash'].includes(body?.method) || typeof body?.accountNumber !== 'string' || !/^[0-9+ -]{7,40}$/.test(body.accountNumber.trim()) || typeof body?.enabled !== 'boolean') return jsonError('Invalid payment settings');
  try {
    await initializeDatabase();
    const { rows } = await pool.query('UPDATE payment_settings SET account_number=$2,enabled=$3,updated_at=now() WHERE method=$1 RETURNING method,account_number,enabled', [body.method,body.accountNumber.trim(),body.enabled]);
    if (!rows[0]) return jsonError('Payment option not found', 404);
    return Response.json(rows[0]);
  } catch { return jsonError('Could not update payment settings', 500); }
}
