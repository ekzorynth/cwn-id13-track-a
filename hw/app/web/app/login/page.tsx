import Header from '@/components/Header';
import LoginForm from '@/components/LoginForm';

// หน้านี้ไม่ตรวจเซสชันและไม่ redirect กลับอัตโนมัติ
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <>
      <Header user={null} />
      <main className="main narrow">
        <section className="card login-card">
          <h1 className="page-title">เข้าสู่ระบบ</h1>
          <p className="muted">ใช้บัญชีที่ได้รับจากผู้ดูแลระบบ</p>
          <LoginForm />
        </section>
      </main>
    </>
  );
}
