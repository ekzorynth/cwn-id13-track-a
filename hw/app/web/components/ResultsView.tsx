'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import OverrideDialog from './OverrideDialog';
import StatusBadge from './StatusBadge';
import { isStatus, OVERRIDABLE, STATUS_HINT, STATUS_LABEL, STATUS_ORDER, type ItemStatus } from './status';

import type { ResultItem } from '@/lib/live';
import { bangkokClock, bangkokDateTime } from './time';

export type { HistoryEntry, ResultItem } from '@/lib/live';

const POLL_MS = 1000;

const fmtTime = bangkokDateTime;

type Filter = 'ALL' | ItemStatus;

export default function ResultsView({
  canOverride,
  showUnitFilter,
  initialItems = null,
  initialAt = null,
}: {
  canOverride: boolean;
  showUnitFilter: boolean;
  /** ข้อมูลรอบแรกจากเซิร์ฟเวอร์ (query เดียวกับ /api/results) · null = ให้เบราว์เซอร์โหลดเอง */
  initialItems?: ResultItem[] | null;
  /** เวลาที่เซิร์ฟเวอร์อ่านข้อมูลรอบแรก (ms) */
  initialAt?: number | null;
}) {
  const [items, setItems] = useState<ResultItem[] | null>(initialItems);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(initialItems ? initialAt : null);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [unit, setUnit] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const kick = useRef<() => void>(() => {});

  // อ่านผลทุก 1 วินาที · รอคำขอก่อนหน้าเสร็จก่อนเริ่มรอบใหม่ จึงไม่ซ้อนกัน
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | null = null;
    async function tick() {
      if (stopped) return;
      clearTimeout(timer);
      ctrl?.abort();
      ctrl = new AbortController();
      const started = Date.now();
      try {
        const res = await fetch('/api/results', { cache: 'no-store', signal: ctrl.signal });
        if (res.status === 401 || res.status === 403) {
          window.location.assign('/login');
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { items?: ResultItem[] };
        if (stopped) return;
        setItems(Array.isArray(data.items) ? data.items : []);
        setUpdatedAt(Date.now());
        setLoadError(null);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        if (!stopped) setLoadError('อ่านผลไม่สำเร็จ กำลังลองใหม่อัตโนมัติ');
      }
      if (!stopped) timer = setTimeout(tick, Math.max(0, POLL_MS - (Date.now() - started)));
    }
    kick.current = () => void tick();
    // มีข้อมูลรอบแรกจากเซิร์ฟเวอร์แล้ว → เริ่มอ่านรอบถัดไปหลัง 1 วินาที
    if (initialItems) timer = setTimeout(tick, POLL_MS);
    else void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ctrl?.abort();
    };
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of items ?? []) {
      if (unit !== 'ALL' && it.unit !== unit) continue;
      c[it.status] = (c[it.status] ?? 0) + 1;
    }
    return c;
  }, [items, unit]);

  const units = useMemo(() => {
    const s = new Set<string>(['U1', 'U2']);
    for (const it of items ?? []) if (it.unit) s.add(it.unit);
    return Array.from(s).sort();
  }, [items]);

  const unitTotal = useMemo(
    () => (items ?? []).filter((it) => unit === 'ALL' || it.unit === unit).length,
    [items, unit],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter(
      (it) =>
        (filter === 'ALL' || it.status === filter) &&
        (unit === 'ALL' || it.unit === unit) &&
        (!q || it.name.toLowerCase().includes(q)),
    );
  }, [items, filter, unit, query]);

  const onEdit = useCallback((id: number) => {
    setNotice(null);
    setEditing(id);
  }, []);

  const editingItem = editing === null ? null : (items ?? []).find((it) => it.id === editing) ?? null;
  const filtered = filter !== 'ALL' || unit !== 'ALL' || query.trim() !== '';

  return (
    <section className="results">
      <div className="toolbar card">
        <div className="chips" role="group" aria-label="กรองตามสถานะ">
          <button
            type="button"
            className={`chip chip-all${filter === 'ALL' ? ' chip-on' : ''}`}
            aria-pressed={filter === 'ALL'}
            onClick={() => setFilter('ALL')}
          >
            ทั้งหมด <span className="chip-n">{unitTotal}</span>
          </button>
          {STATUS_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              className={`chip chip-${s.toLowerCase()}${filter === s ? ' chip-on' : ''}`}
              aria-pressed={filter === s}
              title={STATUS_HINT[s]}
              onClick={() => setFilter(filter === s ? 'ALL' : s)}
            >
              <span className="badge-dot" aria-hidden="true" />
              {STATUS_LABEL[s]} <span className="chip-code">{s}</span> <span className="chip-n">{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="toolbar-row">
          {showUnitFilter ? (
            <label className="field-inline">
              <span>หน่วยงาน</span>
              <select className="input input-sm" value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="ALL">ทุกหน่วยงาน</option>
                {units.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="field-inline grow">
            <span>ค้นหาชื่อไฟล์</span>
            <input
              className="input input-sm"
              type="search"
              value={query}
              placeholder="เช่น c16_b0_t0"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {filtered ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFilter('ALL');
                setUnit('ALL');
                setQuery('');
              }}
            >
              ล้างตัวกรอง
            </button>
          ) : null}
          <span className={`live${loadError ? ' live-bad' : ''}`} aria-live="polite">
            <span className="live-dot" aria-hidden="true" />
            {loadError
              ? loadError
              : updatedAt
                ? `อัปเดตเองทุก 1 วินาที · ล่าสุด ${bangkokClock(updatedAt)}`
                : 'กำลังโหลด...'}
          </span>
        </div>
        <p className="muted small">
          แสดง {visible.length} จาก {items?.length ?? 0} รายการ
          {filtered ? ' (กำลังใช้ตัวกรอง)' : ''}
        </p>
      </div>

      {notice ? (
        <p className="alert alert-ok" role="status">
          {notice}
        </p>
      ) : null}

      <div className="table-wrap card">
        <table className="table results-table">
          <thead>
            <tr>
              <th scope="col">ลำดับ</th>
              <th scope="col">ชื่อไฟล์</th>
              <th scope="col">หน่วยงาน</th>
              <th scope="col">สถานะ</th>
              <th scope="col">ผลนับ (รถยนต์ / รถบัส / รถบรรทุก)</th>
              <th scope="col">ครั้งที่ลอง</th>
              <th scope="col">ผู้ประมวลผล</th>
              <th scope="col">เวลาส่ง</th>
              <th scope="col">ประวัติการแก้{canOverride ? ' / แก้ผล' : ''}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((it) => (
              <Row key={it.id} item={it} sig={JSON.stringify(it)} canOverride={canOverride} onEdit={onEdit} />
            ))}
          </tbody>
        </table>
        {items === null ? <p className="empty">กำลังโหลดรายการ...</p> : null}
        {items !== null && visible.length === 0 ? (
          <p className="empty">{items.length === 0 ? 'ยังไม่มีรายการ' : 'ไม่มีรายการที่ตรงกับตัวกรอง'}</p>
        ) : null}
      </div>

      {canOverride && editingItem ? (
        <OverrideDialog
          item={editingItem}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null);
            setNotice(msg);
            kick.current();
          }}
        />
      ) : null}
    </section>
  );
}

type RowProps = { item: ResultItem; sig: string; canOverride: boolean; onEdit: (id: number) => void };

const Row = memo(
  function Row({ item: it, canOverride, onEdit }: RowProps) {
    const changed = it.original_status !== null && it.original_status !== it.status;
    const editable = isStatus(it.status) && OVERRIDABLE.includes(it.status);
    const a = it.answer;
    return (
      <tr
        data-testid="result-row"
        data-item={it.name}
        data-id={it.id}
        data-unit={it.unit}
        data-urgent={it.urgent ? 'true' : 'false'}
        data-status={it.status}
        data-original-status={it.original_status ?? ''}
        data-seq={it.seq ?? ''}
        data-attempts={it.attempts}
        data-upstream={it.upstream ?? ''}
        data-request-id={it.request_id ?? ''}
        className={`row-${it.status.toLowerCase()}`}
      >
        <td data-label="ลำดับ" className="num">
          {it.seq ?? <span className="muted">-</span>}
        </td>
        <td data-label="ชื่อไฟล์" className="name-cell">
          <span className="file-name">{it.name}</span>
          {it.urgent ? <span className="tag tag-urgent">ด่วน</span> : null}
          <span className="muted small"> #{it.id}</span>
        </td>
        <td data-label="หน่วยงาน">{it.unit}</td>
        <td data-label="สถานะ">
          <StatusBadge status={it.status} />
          {changed ? (
            <span className="orig small">
              เดิม <StatusBadge status={it.original_status} small />
            </span>
          ) : null}
          {it.error && it.status === 'ERROR' ? <span className="err small">{it.error}</span> : null}
        </td>
        <td data-label="ผลนับ" className="num">
          {a ? (
            <span className="counts">
              <span title="รถยนต์">{a.car ?? 0}</span> / <span title="รถบัส">{a.bus ?? 0}</span> /{' '}
              <span title="รถบรรทุก">{a.truck ?? 0}</span>
            </span>
          ) : (
            <span className="muted">-</span>
          )}
        </td>
        <td data-label="ครั้งที่ลอง" className="num">
          {it.attempts}
        </td>
        <td data-label="ผู้ประมวลผล" className="mono small">
          {it.upstream ?? <span className="muted">-</span>}
          {it.request_id ? <span className="muted block">req {it.request_id}</span> : null}
        </td>
        <td data-label="เวลาส่ง" className="small">
          {fmtTime(it.submitted_at)}
        </td>
        <td data-label="ประวัติการแก้" className="actions">
          {it.history.length > 0 ? (
            <details className="history">
              <summary>แก้แล้ว {it.history.length} ครั้ง</summary>
              <ol>
                {it.history.map((h, i) => (
                  <li key={i}>
                    <span className="hist-change">
                      <StatusBadge status={h.from_status} small /> เป็น <StatusBadge status={h.to_status} small />
                    </span>
                    <span className="small">
                      โดย <strong>{h.by}</strong> · {fmtTime(h.at)}
                    </span>
                    <span className="small hist-reason">เหตุผล: {h.reason}</span>
                  </li>
                ))}
              </ol>
            </details>
          ) : (
            <span className="muted small">ยังไม่มีการแก้</span>
          )}
          {canOverride ? (
            <button
              type="button"
              data-testid="override-open"
              className="btn btn-sm btn-secondary"
              disabled={!editable}
              title={editable ? 'แก้สถานะของรายการนี้' : 'แก้ได้เฉพาะสถานะ OK WARN ALERT INVALID'}
              onClick={() => onEdit(it.id)}
            >
              แก้ผล
            </button>
          ) : null}
        </td>
      </tr>
    );
  },
  (prev, next) => prev.sig === next.sig && prev.canOverride === next.canOverride && prev.onEdit === next.onEdit,
);
