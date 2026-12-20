'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import StatusBadge from './StatusBadge';
import { OVERRIDABLE, STATUS_LABEL } from './status';
import type { ResultItem } from './ResultsView';

const MIN_REASON = 10;

export default function OverrideDialog({
  item,
  onClose,
  onDone,
}: {
  item: ResultItem;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const initial = (OVERRIDABLE as readonly string[]).includes(item.status) ? item.status : 'OK';
  const [status, setStatus] = useState<string>(initial);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const length = Array.from(reason.trim()).length;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (length < MIN_REASON) {
      setError(`กรุณาระบุเหตุผลอย่างน้อย ${MIN_REASON} ตัวอักษร (ตอนนี้ ${length} ตัวอักษร)`);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/results/${item.id}/override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; from_status?: string } | null;
      if (res.ok) {
        onDone(`แก้ผล ${item.name} จาก ${data?.from_status ?? item.status} เป็น ${status} แล้ว`);
        return;
      }
      setError(data?.error || `บันทึกไม่สำเร็จ (รหัส ${res.status})`);
    } catch {
      setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    }
    setBusy(false);
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog card" role="dialog" aria-modal="true" aria-labelledby="ov-title">
        <h2 id="ov-title" className="dialog-title">
          แก้ผลการตรวจ
        </h2>
        <p className="small">
          <span className="file-name">{item.name}</span> · หน่วยงาน {item.unit} · สถานะตอนนี้{' '}
          <StatusBadge status={item.status} small />
          {item.original_status ? (
            <>
              {' '}
              · ระบบตัดสินครั้งแรก <StatusBadge status={item.original_status} small />
            </>
          ) : null}
        </p>
        <form className="form" onSubmit={onSubmit} noValidate>
          <label className="field">
            <span className="field-label">สถานะใหม่</span>
            <select
              ref={firstRef}
              data-testid="override-status"
              className="input"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {OVERRIDABLE.map((s) => (
                <option key={s} value={s}>
                  {s} · {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">เหตุผล (อย่างน้อย {MIN_REASON} ตัวอักษร)</span>
            <textarea
              data-testid="override-reason"
              className="input"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <span className={`small ${length >= MIN_REASON ? 'muted' : 'warn-text'}`}>{length} ตัวอักษร</span>
          </label>
          {error ? (
            <p data-testid="override-error" className="alert alert-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
              ยกเลิก
            </button>
            <button data-testid="override-submit" type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'กำลังบันทึก...' : 'บันทึกการแก้ผล'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
