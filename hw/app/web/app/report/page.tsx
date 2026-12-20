import Header from '@/components/Header';
import ReportView from '@/components/ReportView';
import { requirePageRole } from '@/components/guardPage';
import { bangkokToday, getDailyReport, isValidDate, type Row } from '@/lib/report';

export const dynamic = 'force-dynamic';

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const user = await requirePageRole(['reviewer']);
  const sp = await searchParams;
  const asked = typeof sp.date === 'string' ? sp.date : '';
  const today = bangkokToday();
  const date = asked && isValidDate(asked) ? asked : today;
  let rows: Row[] = [];
  let error: string | null = asked && !isValidDate(asked) ? 'รูปแบบวันที่ไม่ถูกต้อง จึงแสดงรายงานของวันนี้แทน' : null;
  try {
    rows = await getDailyReport(date);
  } catch {
    error = 'สร้างรายงานไม่สำเร็จ กรุณาลองใหม่';
  }
  return (
    <>
      <Header user={user} current="/report" />
      <main className="main">
        <div className="page-head">
          <div>
            <h1 className="page-title">รายงานประจำวัน</h1>
            <p className="muted">
              นับตามวันที่ส่งตามเวลา Asia/Bangkok · ใช้สถานะหลังแก้ผล · นับเฉพาะรายการที่ได้สถานะสุดท้าย ·
              อัตราปกติ = OK ÷ (OK + WARN + ALERT) ต่ำกว่า 70.0% แสดงเป็นสีแดง
            </p>
          </div>
        </div>
        <ReportView initialDate={date} initialRows={rows} initialError={error} today={today} />
      </main>
    </>
  );
}
