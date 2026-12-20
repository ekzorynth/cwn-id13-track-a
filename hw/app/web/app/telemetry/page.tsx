import Header from '@/components/Header';
import TelemetryView from '@/components/TelemetryView';
import { requirePageRole } from '@/components/guardPage';
import { getTelemetry, type Telemetry } from '@/lib/live';

export const dynamic = 'force-dynamic';

export default async function TelemetryPage() {
  const user = await requirePageRole(['admin']);
  // ข้อมูลรอบแรกฝังมาใน HTML · อ่านไม่สำเร็จ → ให้เบราว์เซอร์โหลดเองเหมือนเดิม
  let initial: Telemetry | null = null;
  try {
    initial = await getTelemetry();
  } catch (e) {
    console.error('telemetry page failed', (e as Error).message);
  }
  return (
    <>
      <Header user={user} current="/telemetry" />
      <main className="main">
        <div className="page-head">
          <div>
            <h1 className="page-title">สถานะระบบ</h1>
            <p className="muted">
              งานปกติที่ค้างในคิว และสถานะของตัวประมวลผลแต่ละตัว · ไม่พร้อม = คำขอล่าสุดล้มเหลว
              หรือไม่มีคำตอบใน 30 วินาทีขณะที่ตัวอื่นมี
            </p>
          </div>
        </div>
        <TelemetryView initialData={initial} initialAt={Date.now()} />
      </main>
    </>
  );
}
