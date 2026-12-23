import { initializeDatabase, pool } from '@/lib/server/db';
import { isAdminRequest, jsonError } from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(req)) return jsonError('Unauthorized', 401);
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!['verified','rejected'].includes(body?.status) || (body.status === 'rejected' && (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 500))) return jsonError('Provide a valid payment decision and rejection reason');
  try {
    await initializeDatabase();
    const { rows } = await pool.query(`UPDATE order_payments SET status=$2,reviewer=$3,reviewed_at=now(),rejection_reason=$4,updated_at=now()
      WHERE order_number=$1 AND status='pending' AND method <> 'cod'
      RETURNING order_number,method,status,transaction_id,sender_phone,transferred_at,transfer_amount,reviewer,reviewed_at,rejection_reason`,
      [id,body.status,process.env.ADMIN_EMAIL || 'admin',body.status === 'rejected' ? body.reason.trim() : null]);
    if (!rows[0]) return jsonError('Pending wallet payment not found or already reviewed', 409);
    return Response.json(rows[0]);
  } catch { return jsonError('Could not review payment', 500); }
}
