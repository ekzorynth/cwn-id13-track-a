import { NextResponse } from 'next/server';
import { getResults } from '@/lib/live';
import { jsonError, requireRole } from '../_shared/guard';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireRole(['staff', 'reviewer']);
  if (auth.res) return auth.res;
  const user = auth.user;
  // staff เห็นเฉพาะหน่วยงานตัวเอง · reviewer เห็นทุกหน่วยงาน (G12)
  const unit = user.role === 'staff' ? user.unit : null;
  if (user.role === 'staff' && !unit) return jsonError(403, 'บัญชีนี้ไม่มีหน่วยงาน');
  try {
    return NextResponse.json({ items: await getResults(unit) });
  } catch (e) {
    console.error('results failed', (e as Error).message);
    return jsonError(500, 'อ่านผลไม่สำเร็จ');
  }
}
