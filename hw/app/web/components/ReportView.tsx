'use client';

import { useRef, useState } from 'react';
import type { Row } from '@/lib/report';

export default function ReportView({
  initialDate,
  initialRows,
  initialError,
  today,
}: {
  initialDate: string;
  initialRows: Row[];
  initialError: string | null;
  today: string;
}) {
  const [date, setDate] = useState(initialDate);
  const [rows, setRows] = useState<Row[]>(initialRows);
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);
  const reqId = useRef(0);

  async function load(d: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const my = ++reqId.current;
    setBusy(true);
    try {
      const res = await fetch(`/api/report?date=${encodeURIComponent(d)}`, { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) {
        window.location.assign('/login');
        return;
      }
      const data = (await res.json().catch(() => null)) as { rows?: Row[]; error?: string } | null;
      if (my !== reqId.current) return;
      if (res.ok && data && Array.isArray(data.rows)) {
        setRows(data.rows);
        setError(null);
        window.history.replaceState(null, '', `/report?date=${d}`);
      } else {
        setError(data?.error || `โหลดรายงานไม่สำเร็จ (รหัส ${res.status})`);
      }
    } catch {
      if (my === reqId.current) setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    }
    if (my === reqId.current) setBusy(false);
  }

  const sum = rows.reduce(
    (s, r) => ({
      total: s.total + r.total,
      ok: s.ok + r.ok,
      warn: s.warn + r.warn,
      alert: s.alert + r.alert,
      invalid: s.invalid + r.invalid,
      error: s.error + r.error,
    }),
    { total: 0, ok: 0, warn: 0, alert: 0, invalid: 0, error: 0 },
  );

  return (
    <section>
      <div className="toolbar card">
        <div className="toolbar-row">
          <label className="field-inline">
            <span>วันที่</span>
            <input
              data-testid="report-date"
              type="date"
              className="input input-sm"
              value={date}
              max="9999-12-31"
              onChange={(e) => {
                setDate(e.target.value);
                void load(e.target.value);
              }}
            />
          </label>
          {date !== today ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setDate(today);
                void load(today);
              }}
            >
              วันนี้
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load(date)} disabled={busy}>
            {busy ? 'กำลังโหลด...' : 'โหลดใหม่'}
          </button>
          <a
            data-testid="report-export-csv"
            className="btn btn-primary btn-sm"
            href={`/api/report/csv?date=${encodeURIComponent(date)}`}
            download={`report-${date}.csv`}
          >
            ส่งออก CSV
          </a>
        </div>
      </div>

      {error ? (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="table-wrap card">
        <table className="table report-table">
          <thead>
            <tr>
              <th scope="col">หน่วยงาน</th>
              <th scope="col">รวม</th>
              <th scope="col">OK · ปกติ</th>
              <th scope="col">WARN · เฝ้าระวัง</th>
              <th scope="col">ALERT · แจ้งเตือน</th>
              <th scope="col">INVALID · ภาพใช้ไม่ได้</th>
              <th scope="col">ERROR · ไม่สำเร็จ</th>
              <th scope="col">อัตราปกติ (%)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.unit}
                data-testid="report-row"
                data-unit={r.unit}
                data-ok-rate={r.okRate}
                data-alert={r.red ? 'red' : 'none'}
                data-total={r.total}
                data-n-ok={r.ok}
                data-n-warn={r.warn}
                data-n-alert={r.alert}
                data-n-invalid={r.invalid}
                data-n-error={r.error}
                className={r.red ? 'report-red' : undefined}
              >
                <th scope="row" data-label="หน่วยงาน">
                  {r.unit}
                </th>
                <td data-label="รวม" className="num">
                  {r.total}
                </td>
                <td data-label="OK · ปกติ" className="num">
                  {r.ok}
                </td>
                <td data-label="WARN · เฝ้าระวัง" className="num">
                  {r.warn}
                </td>
                <td data-label="ALERT · แจ้งเตือน" className="num">
                  {r.alert}
                </td>
                <td data-label="INVALID · ภาพใช้ไม่ได้" className="num">
                  {r.invalid}
                </td>
                <td data-label="ERROR · ไม่สำเร็จ" className="num">
                  {r.error}
                </td>
                <td data-label="อัตราปกติ (%)" className="num">
                  <span className={`rate ${r.red ? 'rate-red' : r.okRate === 'NA' ? 'rate-na' : 'rate-ok'}`}>
                    {r.okRate}
                    {r.red ? ' · ต่ำกว่าเกณฑ์' : r.okRate === 'NA' ? ' · ไม่มีข้อมูล' : ''}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" data-label="หน่วยงาน">
                รวมทุกหน่วยงาน
              </th>
              <td data-label="รวม" className="num">{sum.total}</td>
              <td data-label="OK · ปกติ" className="num">{sum.ok}</td>
              <td data-label="WARN · เฝ้าระวัง" className="num">{sum.warn}</td>
              <td data-label="ALERT · แจ้งเตือน" className="num">{sum.alert}</td>
              <td data-label="INVALID · ภาพใช้ไม่ได้" className="num">{sum.invalid}</td>
              <td data-label="ERROR · ไม่สำเร็จ" className="num">{sum.error}</td>
              <td data-label="อัตราปกติ (%)" className="num muted">-</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
