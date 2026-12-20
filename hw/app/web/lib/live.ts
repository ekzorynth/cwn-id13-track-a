// query ของหน้าที่อัปเดตสด (/results และ /telemetry) · ใช้ร่วมกันระหว่าง API route และหน้า server
// เพื่อให้ HTML รอบแรกและผลจาก API เหมือนกันทุกประการ
import { pool } from './db';

export type HistoryEntry = { from_status: string; to_status: string; reason: string; by: string; at: string };

export type ResultItem = {
  id: number;
  name: string;
  unit: string;
  urgent: boolean;
  status: string;
  original_status: string | null;
  seq: number | null;
  attempts: number;
  upstream: string | null;
  request_id: string | null;
  answer: { car?: number; bus?: number; truck?: number } | null;
  error: string | null;
  submitted_at: string;
  history: HistoryEntry[];
};

export type Upstream = { upstream: string; state: 'up' | 'down'; count: number };
export type Telemetry = { pending: number; upstreams: Upstream[] };

/** unit = null → ทุกหน่วยงาน (reviewer) · staff ต้องส่งหน่วยงานของตัวเอง */
export async function getResults(unit: string | null): Promise<ResultItem[]> {
  const r = await pool.query(
    `SELECT i.id::int AS id, i.name, b.unit, b.urgent, i.status, i.original_status,
            i.seq::int AS seq, i.attempts, i.upstream, i.request_id, i.answer, i.error,
            b.submitted_at,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'from_status', o.from_status, 'to_status', o.to_status,
                       'reason', o.reason, 'by', u.username, 'at', o.created_at)
                     ORDER BY o.created_at, o.id)
                FROM overrides o JOIN users u ON u.id = o.user_id
               WHERE o.item_id = i.id), '[]'::json) AS history
       FROM items i JOIN batches b ON b.id = i.batch_id
      WHERE ($1::text IS NULL OR b.unit = $1)
      ORDER BY b.submitted_at DESC, i.id DESC`,
    [unit],
  );
  // แปลง Date เป็น ISO string (ผลเหมือน JSON.stringify ของ API เดิม) เพื่อส่งเป็น props ได้
  return r.rows.map((row) => ({
    ...row,
    submitted_at: row.submitted_at instanceof Date ? row.submitted_at.toISOString() : row.submitted_at,
  })) as ResultItem[];
}

export async function getTelemetry(): Promise<Telemetry> {
  const p = await pool.query<{ pending: number }>(
    `SELECT count(*)::int AS pending
       FROM items i JOIN batches b ON b.id = i.batch_id
      WHERE b.urgent = false AND i.status IN ('QUEUED','PROCESSING')`,
  );
  // down: คำขอล่าสุดล้มเหลว หรือไม่มีคำตอบใน 30 วินาทีขณะที่ upstream อื่นมี
  const u = await pool.query<Upstream>(
    `WITH s AS (
       SELECT upstream, answer_count, last_ok, last_answer_at,
              (last_answer_at IS NOT NULL AND last_answer_at >= now() - interval '30 seconds') AS recent
         FROM upstream_stats)
     SELECT s.upstream,
            CASE WHEN NOT s.last_ok THEN 'down'
                 WHEN NOT s.recent AND EXISTS (SELECT 1 FROM s o WHERE o.upstream <> s.upstream AND o.recent)
                   THEN 'down'
                 ELSE 'up' END AS state,
            s.answer_count::int AS count
       FROM s ORDER BY s.upstream`,
  );
  return { pending: p.rows[0]?.pending ?? 0, upstreams: u.rows };
}
