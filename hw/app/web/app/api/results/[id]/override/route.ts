// POST /api/results/[id]/override · reviewer เท่านั้น (G8)
import { NextResponse } from 'next/server';
import { tx } from '@/lib/db';
import { checkReason, type Status } from '@/lib/rules';
import { jsonError, readJson, requireRole } from '../../../_shared/guard';

export const dynamic = 'force-dynamic';

const FINAL: readonly Status[] = ['OK', 'WARN', 'ALERT', 'INVALID'];

class Reject extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['reviewer']);
  if (auth.res) return auth.res;
  const user = auth.user;

  const { id } = await ctx.params;
  if (!/^\d{1,18}$/.test(id)) return jsonError(404, 'ไม่พบรายการ');

  const body = await readJson(req);
  if (!body) return jsonError(400, 'รูปแบบคำขอไม่ถูกต้อง');
  const status = body.status;
  const reason = body.reason;
  if (typeof status !== 'string' || !FINAL.includes(status as Status)) {
    return jsonError(400, 'สถานะใหม่ต้องเป็น OK, WARN, ALERT หรือ INVALID');
  }
  if (typeof reason !== 'string') return jsonError(400, 'กรุณาระบุเหตุผล');
  const reasonError = checkReason(reason);
  if (reasonError) return jsonError(400, reasonError);

  try {
    const result = await tx(async (c) => {
      const r = await c.query<{ status: string }>('SELECT status FROM items WHERE id = $1 FOR UPDATE', [id]);
      const cur = r.rows[0];
      if (!cur) throw new Reject(404, 'ไม่พบรายการ');
      if (!FINAL.includes(cur.status as Status)) {
        throw new Reject(409, `แก้ผลได้เฉพาะรายการที่มีสถานะ OK, WARN, ALERT หรือ INVALID (ตอนนี้ ${cur.status})`);
      }
      await c.query(
        'INSERT INTO overrides (item_id, user_id, from_status, to_status, reason) VALUES ($1,$2,$3,$4,$5)',
        [id, user.id, cur.status, status, reason.trim()],
      );
      // original_status ไม่เปลี่ยน
      await c.query('UPDATE items SET status = $2 WHERE id = $1', [id, status]);
      return { id: Number(id), from_status: cur.status, status };
    });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof Reject) return jsonError(e.status, e.message);
    console.error('override failed', (e as Error).message);
    return jsonError(500, 'บันทึกการแก้ผลไม่สำเร็จ');
  }
}
