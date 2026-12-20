'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';

// ตรวจฝั่งเบราว์เซอร์เพื่อแจ้งเร็ว · เซิร์ฟเวอร์ตรวจซ้ำเสมอ (ค่าเดียวกับ lib/rules.ts ซึ่ง import ค่าเข้ามาไม่ได้)
const MAX_ITEMS = 30;
const MAX_URGENT = 5;
const MAX_BYTES = 5_242_880;

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} ไบต์`;
}

async function isJpgOrPng(f: File): Promise<boolean> {
  try {
    const b = new Uint8Array(await f.slice(0, 8).arrayBuffer());
    const jpg = b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const png =
      b.length >= 8 &&
      b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
    return jpg || png;
  } catch {
    return false;
  }
}

async function checkLocal(files: File[], urgent: boolean): Promise<string | null> {
  if (files.length < 1) return 'กรุณาเลือกภาพอย่างน้อย 1 ภาพ';
  if (files.length > MAX_ITEMS) return `ส่งได้ไม่เกินชุดละ ${MAX_ITEMS} ภาพ (ชุดนี้มี ${files.length} ภาพ)`;
  if (urgent && files.length > MAX_URGENT) {
    return `ชุดด่วนส่งได้ไม่เกิน ${MAX_URGENT} ภาพ (ชุดนี้มี ${files.length} ภาพ)`;
  }
  for (const f of files) {
    if (f.size > MAX_BYTES) {
      return `ไฟล์ ${f.name} มีขนาด ${f.size} ไบต์ เกิน 5 MB (${MAX_BYTES} ไบต์) จึงไม่รับทั้งชุด`;
    }
  }
  for (const f of files) {
    if (!(await isJpgOrPng(f))) return `ไฟล์ ${f.name} ไม่ใช่ภาพ JPG หรือ PNG จึงไม่รับทั้งชุด`;
  }
  return null;
}

export default function SubmitForm() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [urgent, setUrgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ batchId: number; count: number; urgent: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // state เปลี่ยนไม่ทันเมื่อกดซ้ำติดกัน จึงกันด้วย ref ไม่ให้ได้ชุดซ้ำ

  const totalBytes = files.reduce((s, f) => s + f.size, 0);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setError(null);
    setDone(null);
    const list = Array.from(inputRef.current?.files ?? files);
    const local = await checkLocal(list, urgent);
    if (local) {
      setError(local);
      sending.current = false;
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      for (const f of list) fd.append('files', f, f.name);
      fd.append('urgent', urgent ? 'true' : 'false');
      const res = await fetch('/api/submit', { method: 'POST', body: fd });
      const data = (await res.json().catch(() => null)) as
        | { batchId?: number; count?: number; error?: string }
        | null;
      if (res.status === 201 && data && typeof data.batchId === 'number') {
        setDone({ batchId: data.batchId, count: data.count ?? list.length, urgent });
        setFiles([]);
        setUrgent(false);
        if (inputRef.current) inputRef.current.value = '';
      } else if (res.status === 401) {
        setError('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
      } else if (res.status === 429) {
        const wait = res.headers.get('Retry-After');
        setError(data?.error || `คิวงานเต็ม กรุณาส่งใหม่ในอีก ${wait ?? 'ไม่กี่'} วินาที`);
      } else {
        setError(data?.error || `ส่งไม่สำเร็จ (รหัส ${res.status})`);
      }
    } catch {
      setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    }
    setBusy(false);
    sending.current = false;
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <label className="field">
        <span className="field-label">เลือกภาพ (เลือกได้หลายไฟล์)</span>
        <input
          ref={inputRef}
          data-testid="submit-files"
          type="file"
          name="files"
          multiple
          accept="image/jpeg,image/png,.jpg,.jpeg,.png"
          className="input input-file"
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []));
            setError(null);
            setDone(null);
          }}
        />
      </label>
      <p className="muted small" aria-live="polite">
        {files.length > 0
          ? `เลือกแล้ว ${files.length} ภาพ · รวม ${fmtBytes(totalBytes)}`
          : 'ยังไม่ได้เลือกภาพ'}
      </p>

      <label className="check">
        <input
          data-testid="submit-urgent"
          type="checkbox"
          name="urgent"
          checked={urgent}
          onChange={(e) => setUrgent(e.target.checked)}
        />
        <span>
          <strong>งานด่วน</strong>
          <span className="muted small"> · ได้คิวก่อนงานปกติ ส่งได้ไม่เกิน {MAX_URGENT} ภาพต่อชุด</span>
        </span>
      </label>

      {error ? (
        <p data-testid="submit-error" className="alert alert-error" role="alert">
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="alert alert-ok" role="status">
          รับชุดที่ {done.batchId} แล้ว {done.count} ภาพ{done.urgent ? ' (ด่วน)' : ''} ·{' '}
          <Link href="/results">ดูผลการตรวจ</Link>
        </p>
      ) : null}

      <button data-testid="submit-send" type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'กำลังส่ง...' : 'ส่งภาพ'}
      </button>
    </form>
  );
}
