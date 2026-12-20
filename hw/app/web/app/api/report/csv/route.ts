import { bangkokToday, getDailyReport, isValidDate, toCsv } from '@/lib/report';
import { jsonError, requireRole } from '../../_shared/guard';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await requireRole(['reviewer']);
  if (auth.res) return auth.res;
  const date = new URL(req.url).searchParams.get('date') || bangkokToday();
  if (!isValidDate(date)) return jsonError(400, 'รูปแบบวันที่ไม่ถูกต้อง (YYYY-MM-DD)');
  try {
    const csv = toCsv(await getDailyReport(date));
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="report-${date}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    console.error('report csv failed', (e as Error).message);
    return jsonError(500, 'สร้างไฟล์ CSV ไม่สำเร็จ');
  }
}
