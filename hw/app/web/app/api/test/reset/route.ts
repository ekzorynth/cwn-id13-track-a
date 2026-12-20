// POST /api/test/reset · ล้างรายการ ผล รายงาน ตัวนับ upstream · คงบัญชี · seq เริ่มที่ 1
// ขั้นตอน: หยุดหยิบงาน → รองานที่กำลังเรียกโมเดลจบ (สูงสุด WAIT_MS) → ล้างข้อมูลใน transaction
// เดียวที่ล็อก dispatcher_state → เปิด Dispatcher · งานที่ยังค้างถือว่าถูกยกเลิก: แถวถูกลบแล้ว
// ผลที่กลับมาทีหลังจึงอัปเดตไม่โดนแถวใด (ไม่ RESTART IDENTITY เพื่อให้ id เก่าไม่ซ้ำกับงานใหม่)
import { NextResponse } from 'next/server';
import { pool, tx } from '@/lib/db';
import { checkTestKey } from '../../_shared/guard';

export const dynamic = 'force-dynamic';

const WAIT_MS = 5000;

export async function POST(req: Request) {
  const denied = checkTestKey(req);
  if (denied) return denied;

  await pool.query('UPDATE dispatcher_state SET paused = true WHERE id = 1');
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const r = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM items WHERE status = 'PROCESSING'",
    );
    if ((r.rows[0]?.n ?? 0) === 0) break;
    await new Promise((res) => setTimeout(res, 100));
  }

  await tx(async (c) => {
    await c.query('SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE');
    await c.query('TRUNCATE overrides, items, batches, upstream_stats');
    await c.query(
      'UPDATE dispatcher_state SET paused = false, urgent_streak = 0, next_seq = 1 WHERE id = 1',
    );
  });
  return NextResponse.json({ status: 'ok' });
}
