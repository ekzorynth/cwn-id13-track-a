import Link from 'next/link';
import Header from '@/components/Header';

export default function NotFound() {
  return (
    <>
      <Header user={null} />
      <main className="main narrow">
        <section className="card">
          <h1 className="page-title">ไม่พบหน้านี้</h1>
          <p className="muted">ที่อยู่ที่เปิดไม่มีอยู่ในระบบ</p>
          <p>
            <Link href="/login" className="btn btn-primary">
              ไปหน้าเข้าสู่ระบบ
            </Link>
          </p>
        </section>
      </main>
    </>
  );
}
