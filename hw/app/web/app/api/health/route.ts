import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // ตารางที่ migrate สร้าง + seed ครบ จึงถือว่าพร้อม
    const r = await pool.query(
      `SELECT (SELECT count(*)::int FROM users) AS users,
              (SELECT count(*)::int FROM dispatcher_state WHERE id = 1) AS state`,
    );
    const row = r.rows[0] as { users: number; state: number } | undefined;
    if (!row || row.users < 4 || row.state !== 1) {
      return NextResponse.json({ status: 'starting' }, { status: 503 });
    }
    return NextResponse.json({ status: 'ok' });
  } catch {
    return NextResponse.json({ status: 'unavailable' }, { status: 503 });
  }
}
