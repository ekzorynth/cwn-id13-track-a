import { NextResponse } from 'next/server';
import { bangkokToday, getDailyReport, isValidDate } from '@/lib/report';
import { jsonError, requireRole } from '../_shared/guard';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await requireRole(['reviewer']);
  if (auth.res) return auth.res;
  const date = new URL(req.url).searchParams.get('date') || bangkokToday();
  if (!isValidDate(date)) return jsonError(400, 'รูปแบบวันที่ไม่ถูกต้อง (YYYY-MM-DD)');
  try {
    return NextResponse.json({ date, rows: await getDailyReport(date) });
  } catch (e) {
    console.error('report failed', (e as Error).message);
    return jsonError(500, 'สร้างรายงานไม่สำเร็จ');
  }
}
