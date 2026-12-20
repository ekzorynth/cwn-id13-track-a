import Header from '@/components/Header';
import SubmitForm from '@/components/SubmitForm';
import { requirePageRole } from '@/components/guardPage';

export const dynamic = 'force-dynamic';

export default async function SubmitPage() {
  const user = await requirePageRole(['staff']);
  return (
    <>
      <Header user={user} current="/submit" />
      <main className="main narrow">
        <section className="card">
          <h1 className="page-title">ส่งภาพกล้องจราจร</h1>
          <p className="muted">
            ส่งในนามหน่วยงาน <strong>{user.unit ?? '-'}</strong> · ชุดละ 1–30 ภาพ · ภาพ JPG หรือ PNG ไม่เกิน 5 MB
            ต่อภาพ · ชุดด่วนไม่เกิน 5 ภาพ · ถ้ามีภาพใดผิดเงื่อนไข ระบบจะไม่รับทั้งชุด
          </p>
          <SubmitForm />
        </section>
      </main>
    </>
  );
}
