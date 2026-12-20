// POST /api/submit · staff เท่านั้น · ตรวจ G1 G2 G3 ที่เซิร์ฟเวอร์เสมอ
// G6: pg_advisory_xact_lock → นับ P → INSERT ทั้งชุด ใน transaction เดียวกัน
import { NextResponse } from 'next/server';
import { tx } from '@/lib/db';
import { readImageInfo } from '@/lib/image';
import { MAX_FILE_BYTES, admitNormal, checkBatch } from '@/lib/rules';
import { jsonError, requireRole } from '../_shared/guard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** คีย์ของ advisory lock สำหรับเพดานงานปกติ (G6) */
const PENDING_LOCK_KEY = 430_006;

type Prepared = { name: string; image: Buffer; width: number; height: number };

class Reject extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

function cleanName(raw: string, index: number): string {
  // ตัดอักขระควบคุมและ path ออก เก็บเฉพาะชื่อไฟล์
  const base = raw.split(/[\\/]/).pop() ?? '';
  const name = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (name || `image-${index + 1}`).slice(0, 255);
}

export async function POST(req: Request) {
  const auth = await requireRole(['staff']);
  if (auth.res) return auth.res;
  const user = auth.user;
  if (user.unit !== 'U1' && user.unit !== 'U2') return jsonError(403, 'บัญชีนี้ไม่มีหน่วยงาน');

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError(400, 'รูปแบบคำขอไม่ถูกต้อง ต้องส่งเป็น multipart/form-data');
  }

  // urgent: ต้องเป็น true หรือ false (ไม่ส่ง = false)
  const urgentRaw = form.get('urgent');
  let urgent: boolean;
  if (urgentRaw === null || urgentRaw === 'false') urgent = false;
  else if (urgentRaw === 'true') urgent = true;
  else return jsonError(400, 'ค่า urgent ต้องเป็น true หรือ false');

  const entries = form.getAll('files');
  const files: File[] = [];
  for (const e of entries) {
    if (typeof e === 'string') return jsonError(400, 'รายการที่ส่งต้องเป็นไฟล์ภาพเท่านั้น');
    files.push(e);
  }

  // G1 + G3 ก่อนเปิด transaction
  const batchError = checkBatch(files.length, urgent);
  if (batchError) return jsonError(400, batchError);

  // G2: ผิด 1 รายการ ปฏิเสธทั้งชุด
  const prepared: Prepared[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const name = cleanName(f.name ?? '', i);
    if (f.size > MAX_FILE_BYTES) {
      return jsonError(400, `ไฟล์ ${name} มีขนาด ${f.size} ไบต์ เกิน 5 MB (${MAX_FILE_BYTES} ไบต์)`);
    }
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length > MAX_FILE_BYTES) {
      return jsonError(400, `ไฟล์ ${name} มีขนาดเกิน 5 MB (${MAX_FILE_BYTES} ไบต์)`);
    }
    const info = readImageInfo(buf);
    if (info === null) return jsonError(400, `ไฟล์ ${name} ไม่ใช่ภาพ JPG หรือ PNG`);
    prepared.push({ name, image: buf, width: info.width, height: info.height });
  }

  try {
    const batchId = await tx(async (c) => {
      if (!urgent) {
        // G6: ล็อกก่อนนับ ทำให้ 2 ชุดที่ส่งพร้อมกันไม่เกินเพดาน · ปล่อยเมื่อ commit/rollback
        await c.query('SELECT pg_advisory_xact_lock($1)', [PENDING_LOCK_KEY]);
        const r = await c.query<{ p: number }>(
          `SELECT count(*)::int AS p
             FROM items i JOIN batches b ON b.id = i.batch_id
            WHERE b.urgent = false AND i.status IN ('QUEUED','PROCESSING')`,
        );
        const pending = r.rows[0]?.p ?? 0;
        const admit = admitNormal(pending, prepared.length);
        if (!admit.ok) {
          throw new Reject(
            429,
            `คิวงานปกติเต็ม (ค้าง ${pending} รายการ เพดาน 200) กรุณาส่งใหม่ในอีก ${admit.retryAfter} วินาที`,
            { 'Retry-After': String(admit.retryAfter) },
          );
        }
      }
      const b = await c.query<{ id: string }>(
        'INSERT INTO batches (user_id, unit, urgent) VALUES ($1,$2,$3) RETURNING id',
        [user.id, user.unit, urgent],
      );
      const id = b.rows[0].id;
      for (const p of prepared) {
        await c.query(
          `INSERT INTO items (batch_id, name, image, width, height, status, attempts)
           VALUES ($1,$2,$3,$4,$5,'QUEUED',0)`,
          [id, p.name, p.image, p.width, p.height],
        );
      }
      return Number(id);
    });
    return NextResponse.json({ batchId, count: prepared.length }, { status: 201 });
  } catch (e) {
    if (e instanceof Reject) return jsonError(e.status, e.message, e.headers);
    console.error('submit failed', (e as Error).message);
    return jsonError(500, 'บันทึกชุดไม่สำเร็จ กรุณาลองใหม่');
  }
}
