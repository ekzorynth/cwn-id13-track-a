'use client';

import { useState, type FormEvent } from 'react';

export default function LoginForm() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!username.trim() || !password) {
      setError('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = (await res.json().catch(() => null)) as { home?: string; error?: string } | null;
      if (res.ok && data?.home) {
        window.location.assign(data.home);
        return;
      }
      setError(data?.error || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    } catch {
      setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    }
    setBusy(false);
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <label className="field">
        <span className="field-label">ชื่อผู้ใช้</span>
        <input
          data-testid="login-username"
          name="username"
          autoComplete="username"
          className="input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="field-label">รหัสผ่าน</span>
        <input
          data-testid="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error ? (
        <p data-testid="login-error" className="alert alert-error" role="alert">
          {error}
        </p>
      ) : null}
      <button data-testid="login-submit" type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}
      </button>
    </form>
  );
}
