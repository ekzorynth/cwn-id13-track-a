// POST /api/test/reset · ล้างรายการ ผล รายงาน ตัวนับ upstream · คงบัญชี · seq เริ่มที่ 1
// ขั้นตอน: หยุดหยิบงานและยกเลิกคำขอที่ค้างทันที → ล้างข้อมูลใน transaction เดียว → เปิดหยิบงานต่อ
// (ไม่ RESTART IDENTITY เพื่อให้ id เก่าไม่ซ้ำกับงานใหม่)
import { NextResponse } from 'next/server';
import { withDispatcherStopped } from '@/dispatcher';
import { tx } from '@/lib/db';
import { checkTestKey } from '../../_shared/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const denied = checkTestKey(req);
  if (denied) return denied;

  await withDispatcherStopped(() =>
    tx(async (c) => {
      await c.query('SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE');
      await c.query('TRUNCATE overrides, items, batches, upstream_stats');
      await c.query(
        'UPDATE dispatcher_state SET paused = false, urgent_streak = 0, next_seq = 1 WHERE id = 1',
      );
    }),
  );
  return NextResponse.json({ status: 'ok' });
}
