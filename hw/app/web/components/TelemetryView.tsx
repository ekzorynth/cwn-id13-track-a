'use client';

import { useEffect, useState } from 'react';

import type { Telemetry as Data } from '@/lib/live';
import { bangkokClock } from './time';

const POLL_MS = 1000;
const PENDING_LIMIT = 200;

export default function TelemetryView({
  initialData = null,
  initialAt = null,
}: {
  /** ข้อมูลรอบแรกจากเซิร์ฟเวอร์ (query เดียวกับ /api/telemetry) · null = ให้เบราว์เซอร์โหลดเอง */
  initialData?: Data | null;
  /** เวลาที่เซิร์ฟเวอร์อ่านข้อมูลรอบแรก (ms) */
  initialAt?: number | null;
} = {}) {
  const [data, setData] = useState<Data | null>(initialData);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(initialData ? initialAt : null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function tick() {
      const started = Date.now();
      try {
        const res = await fetch('/api/telemetry', { cache: 'no-store' });
        if (res.status === 401 || res.status === 403) {
          window.location.assign('/login');
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const d = (await res.json()) as Data;
        if (stopped) return;
        setData({ pending: d.pending ?? 0, upstreams: Array.isArray(d.upstreams) ? d.upstreams : [] });
        setUpdatedAt(Date.now());
        setError(null);
      } catch {
        if (!stopped) setError('อ่านสถานะไม่สำเร็จ กำลังลองใหม่อัตโนมัติ');
      }
      if (!stopped) timer = setTimeout(tick, Math.max(0, POLL_MS - (Date.now() - started)));
    }
    // มีข้อมูลรอบแรกจากเซิร์ฟเวอร์แล้ว → เริ่มอ่านรอบถัดไปหลัง 1 วินาที
    if (initialData) timer = setTimeout(tick, POLL_MS);
    else void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const pending = data?.pending ?? 0;
  const pct = Math.min(100, Math.round((pending / PENDING_LIMIT) * 100));
  const totalAnswers = (data?.upstreams ?? []).reduce((s, u) => s + u.count, 0);

  return (
    <section>
      <p className={`live${error ? ' live-bad' : ''}`} aria-live="polite">
        <span className="live-dot" aria-hidden="true" />
        {error
          ? error
          : updatedAt
            ? `อัปเดตเองทุก 1 วินาที · ล่าสุด ${bangkokClock(updatedAt)}`
            : 'กำลังโหลด...'}
      </p>

      <div className="stat-grid">
        <div className="card stat">
          <span className="stat-label">งานปกติค้างในคิว</span>
          <span className="stat-value">
            <span data-testid="telemetry-pending" data-pending={pending}>
              {pending}
            </span>
            <span className="stat-unit"> / {PENDING_LIMIT} รายการ</span>
          </span>
          <span className="meter" aria-hidden="true">
            <span
              className={`meter-bar${pct >= 100 ? ' meter-full' : pct >= 75 ? ' meter-high' : ''}`}
              style={{ width: `${pct}%` }}
            />
          </span>
          <span className="muted small">
            {pct >= 100 ? 'คิวเต็ม ชุดปกติใหม่จะถูกปฏิเสธชั่วคราว' : 'นับรายการที่รอคิวและกำลังประมวลผล'}
          </span>
        </div>
        <div className="card stat">
          <span className="stat-label">ตัวประมวลผลที่พร้อม</span>
          <span className="stat-value">
            {(data?.upstreams ?? []).filter((u) => u.state === 'up').length}
            <span className="stat-unit"> / {data?.upstreams.length ?? 0} ตัว</span>
          </span>
          <span className="muted small">ตอบรวม {totalAnswers} รายการ</span>
        </div>
      </div>

      <div className="table-wrap card">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">ตัวประมวลผล (upstream)</th>
              <th scope="col">สถานะ</th>
              <th scope="col">จำนวนที่ตอบ</th>
              <th scope="col">สัดส่วน</th>
            </tr>
          </thead>
          <tbody>
            {(data?.upstreams ?? []).map((u) => (
              <tr
                key={u.upstream}
                data-testid="upstream-row"
                data-upstream={u.upstream}
                data-state={u.state}
                data-count={u.count}
              >
                <td data-label="ตัวประมวลผล" className="mono">
                  {u.upstream}
                </td>
                <td data-label="สถานะ">
                  <span className={`badge ${u.state === 'up' ? 'badge-ok' : 'badge-alert'}`}>
                    <span className="badge-dot" aria-hidden="true" />
                    <span className="badge-code">{u.state}</span>
                    <span className="badge-label">{u.state === 'up' ? 'พร้อมใช้งาน' : 'ไม่พร้อม'}</span>
                  </span>
                </td>
                <td data-label="จำนวนที่ตอบ" className="num">
                  {u.count}
                </td>
                <td data-label="สัดส่วน" className="num">
                  {totalAnswers > 0 ? `${((u.count / totalAnswers) * 100).toFixed(1)}%` : '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.upstreams.length === 0 ? (
          <p className="empty">ยังไม่มีตัวประมวลผลที่เคยตอบ (จะแสดงเมื่อมีงานถูกส่งไปประมวลผล)</p>
        ) : null}
        {!data ? <p className="empty">กำลังโหลด...</p> : null}
      </div>
    </section>
  );
}
