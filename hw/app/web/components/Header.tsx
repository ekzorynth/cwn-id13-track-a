import Link from 'next/link';
import type { User } from '@/lib/auth';
import LogoutButton from './LogoutButton';

const ROLE_LABEL: Record<User['role'], string> = {
  staff: 'ผู้ส่งงาน',
  reviewer: 'ผู้ตรวจทาน',
  admin: 'ผู้ดูแลระบบ',
};

const LINKS: Record<User['role'], { href: string; label: string }[]> = {
  staff: [
    { href: '/submit', label: 'ส่งภาพ' },
    { href: '/results', label: 'ผลการตรวจ' },
  ],
  reviewer: [
    { href: '/results', label: 'ผลการตรวจ' },
    { href: '/report', label: 'รายงานประจำวัน' },
  ],
  admin: [{ href: '/telemetry', label: 'สถานะระบบ' }],
};

export default function Header({ user, current }: { user: User | null; current?: string }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href={user ? LINKS[user.role][0].href : '/login'} className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={36} height={36} className="brand-logo" />
          <span className="brand-text">
            <span className="brand-name">RoadCount</span>
            <span className="brand-sub">ระบบนับรถจากภาพกล้องจราจร</span>
          </span>
        </Link>
        {user ? (
          <>
            <nav className="nav" aria-label="เมนูหลัก">
              {LINKS[user.role].map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className={`nav-link${current === l.href ? ' nav-link-active' : ''}`}
                  aria-current={current === l.href ? 'page' : undefined}
                >
                  {l.label}
                </Link>
              ))}
            </nav>
            <div className="who">
              <span className="who-name">{user.username}</span>
              <span className="who-role">
                {ROLE_LABEL[user.role]}
                {user.unit ? ` · หน่วยงาน ${user.unit}` : user.role === 'reviewer' ? ' · ทุกหน่วยงาน' : ''}
              </span>
              <LogoutButton />
            </div>
          </>
        ) : null}
      </div>
    </header>
  );
}
