import Header from '@/components/Header';
import ResultsView from '@/components/ResultsView';
import { requirePageRole } from '@/components/guardPage';
import { getResults, type ResultItem } from '@/lib/live';

export const dynamic = 'force-dynamic';

export default async function ResultsPage() {
  const user = await requirePageRole(['staff', 'reviewer']);
  const isReviewer = user.role === 'reviewer';
  // ข้อมูลรอบแรกฝังมาใน HTML ด้วยสิทธิ์เดียวกับ /api/results: staff เห็นเฉพาะหน่วยงานตัวเอง
  // staff ไม่มีหน่วยงาน หรืออ่านไม่สำเร็จ → ไม่ส่งข้อมูล ให้เบราว์เซอร์จัดการเหมือนเดิม
  const unit = user.role === 'staff' ? user.unit : null;
  let initial: ResultItem[] | null = null;
  if (isReviewer || unit) {
    try {
      initial = await getResults(unit);
    } catch (e) {
      console.error('results page failed', (e as Error).message);
    }
  }
  return (
    <>
      <Header user={user} current="/results" />
      <main className="main wide">
        <div className="page-head">
          <div>
            <h1 className="page-title">ผลการตรวจภาพ</h1>
            <p className="muted">
              {isReviewer
                ? 'แสดงทุกรายการของทุกหน่วยงานในหน้าเดียว รายการใหม่อยู่บน · แก้ผลได้เฉพาะรายการที่มีสถานะ OK WARN ALERT หรือ INVALID'
                : `แสดงทุกรายการของหน่วยงาน ${user.unit ?? '-'} ในหน้าเดียว รายการใหม่อยู่บน`}
            </p>
          </div>
        </div>
        <ResultsView canOverride={isReviewer} showUnitFilter={isReviewer} initialItems={initial} initialAt={Date.now()} />
      </main>
    </>
  );
}
