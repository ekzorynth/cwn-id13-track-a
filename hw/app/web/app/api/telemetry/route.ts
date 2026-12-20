import { NextResponse } from 'next/server';
import { getTelemetry } from '@/lib/live';
import { jsonError, requireRole } from '../_shared/guard';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireRole(['admin']);
  if (auth.res) return auth.res;
  try {
    return NextResponse.json(await getTelemetry());
  } catch (e) {
    console.error('telemetry failed', (e as Error).message);
    return jsonError(500, 'อ่านสถานะระบบไม่สำเร็จ');
  }
}
