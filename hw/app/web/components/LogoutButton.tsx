'use client';

import { useState } from 'react';

export default function LogoutButton() {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    let home = '/login';
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' });
      const data: unknown = await res.json().catch(() => null);
      if (data && typeof data === 'object' && typeof (data as { home?: unknown }).home === 'string') {
        home = (data as { home: string }).home;
      }
    } catch {
      /* ไปหน้าเข้าสู่ระบบอยู่ดี */
    }
    window.location.assign(home);
  }
  return (
    <button type="button" className="btn btn-ghost" onClick={logout} disabled={busy}>
      {busy ? 'กำลังออก...' : 'ออกจากระบบ'}
    </button>
  );
}
