// Outbox Dispatcher ตาม docs/DESIGN.md หัวข้อ 6 (G4 · G5) · ทำงานใน process ของ web
//
// - หยิบงานทีละ 1 รายการทั้งระบบภายใต้ล็อก dispatcher_state (FOR UPDATE) ใน transaction เดียว
//   ออก seq จาก next_seq และตั้ง PROCESSING แล้ว commit ก่อนเรียกโมเดล
// - เรียกโมเดลพร้อมกันได้ DISPATCH_CONCURRENCY รายการ (ค่าเริ่มต้น 8)
// - ลองซ้ำใน worker เดิม ไม่เกิน MAX_ATTEMPTS ครั้งรวม · บันทึก attempts ก่อนส่งทุกครั้ง
// - รีสตาร์ท: รายการ PROCESSING ที่ไม่มี worker ถือ ทำต่อจาก attempts และ seq เดิม
// - reset ระหว่างงานค้าง: ทุกการเขียนของ worker มีเงื่อนไขว่าแถวยังเป็นแถวเดิม (xmin ตรงกับที่ worker
//   เขียนไว้ล่าสุด) ถ้าแถวถูกลบหรือถูกเขียนทับ ผลเก่าจะถูกทิ้ง ไม่แตะ upstream_stats และไม่ทำให้ระบบล้ม
import type { PoolClient } from 'pg'
import { pool, tx } from '../lib/db'
import { callModel, splitUpstream, type ModelResult } from '../lib/ai'
import { evaluateStatus, pickUrgent, MAX_ATTEMPTS, type Answer } from '../lib/rules'

const POLL_MS = 250
const ERROR_BACKOFF_MS = 1000
/** รอก่อนครั้งที่ 2 และครั้งที่ 3 */
const RETRY_DELAYS_MS = [500, 1000]

type Claimed = {
  id: string
  seq: string
  attempts: number
  name: string
  width: number
  height: number
  xmin: string
}

type Worker = { id: string; ctrl: AbortController; done: Promise<void> }

type State = {
  started: boolean
  holds: number
  workers: Map<string, Worker>
  claiming: Promise<void> | null
  wake: (() => void) | null
  epoch: number
}

const g = globalThis as unknown as { __rcDispatcher?: State }
const S: State =
  g.__rcDispatcher ??
  (g.__rcDispatcher = {
    started: false,
    holds: 0,
    workers: new Map(),
    claiming: null,
    wake: null,
    epoch: 0,
  })

function concurrency(): number {
  const n = Number(process.env.DISPATCH_CONCURRENCY)
  return Number.isInteger(n) && n > 0 ? n : 8
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const t = setTimeout(done, ms)
    function done() {
      clearTimeout(t)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}

/** รอจนครบเวลา หรือจนมีคนปลุก (kickDispatcher / worker ว่าง) */
function idle(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms)
    function done() {
      clearTimeout(t)
      if (S.wake === done) S.wake = null
      resolve()
    }
    S.wake = done
  })
}

/** ปลุก loop ให้หยิบงานทันที (เช่นหลังบันทึกชุดใหม่ หรือเปิด Dispatcher) */
export function kickDispatcher(): void {
  S.wake?.()
}

// ---------------------------------------------------------------- หยิบงาน (G4)

const PICK_COLS = `i.id::text AS id, i.seq::text AS seq, i.attempts, i.name, i.width, i.height`

async function pickOldest(c: PoolClient, urgent: boolean): Promise<string | null> {
  const r = await c.query<{ id: string }>(
    `SELECT i.id::text AS id
       FROM items i JOIN batches b ON b.id = i.batch_id
      WHERE i.status = 'QUEUED' AND b.urgent = $1
      ORDER BY b.submitted_at, i.id
      FOR UPDATE OF i SKIP LOCKED
      LIMIT 1`,
    [urgent],
  )
  return r.rows[0]?.id ?? null
}

/**
 * 1 transaction: ล็อก dispatcher_state → (ทำต่อรายการ PROCESSING ที่ค้าง) หรือ
 * หาด่วน/ปกติที่เก่าที่สุด → ตัดสินด้วย pickUrgent → ปรับ urgent_streak → ออก seq → PROCESSING
 */
async function claimOne(): Promise<Claimed | null> {
  const busy = [...S.workers.keys()]
  return tx(async (c) => {
    const st = await c.query<{ paused: boolean; urgent_streak: number; next_seq: string }>(
      `SELECT paused, urgent_streak, next_seq::text AS next_seq FROM dispatcher_state WHERE id = 1 FOR UPDATE`,
    )
    const s = st.rows[0]
    if (!s || s.paused) return null

    // งานค้างจากการรีสตาร์ท (หรือ worker ที่ล้มระหว่างทาง): ใช้ seq และ attempts เดิม
    const orphan = await c.query<Omit<Claimed, 'xmin'> & { xmin: string }>(
      `SELECT ${PICK_COLS}, i.xmin::text AS xmin
         FROM items i
        WHERE i.status = 'PROCESSING' AND NOT (i.id = ANY($1::bigint[]))
        ORDER BY i.seq NULLS LAST, i.id
        FOR UPDATE SKIP LOCKED
        LIMIT 1`,
      [busy],
    )
    if (orphan.rows[0]) {
      const o = orphan.rows[0]
      if (o.seq === null) {
        // ไม่ควรเกิด แต่ถ้าเกิดให้ออก seq ต่อเนื่อง
        const u = await c.query<{ seq: string; xmin: string }>(
          `UPDATE items SET seq = $2 WHERE id = $1 RETURNING seq::text AS seq, xmin::text AS xmin`,
          [o.id, s.next_seq],
        )
        await c.query(`UPDATE dispatcher_state SET next_seq = next_seq + 1 WHERE id = 1`)
        return { ...o, seq: u.rows[0].seq, xmin: u.rows[0].xmin }
      }
      return o
    }

    const urgentId = await pickOldest(c, true)
    const normalId = await pickOldest(c, false)
    if (!urgentId && !normalId) return null
    const takeUrgent = pickUrgent({
      urgentStreak: s.urgent_streak,
      hasUrgent: urgentId !== null,
      hasNormal: normalId !== null,
    })
    const id = takeUrgent ? urgentId! : normalId!

    await c.query(
      `UPDATE dispatcher_state
          SET urgent_streak = ${takeUrgent ? 'urgent_streak + 1' : '0'},
              next_seq = next_seq + 1
        WHERE id = 1`,
    )
    const u = await c.query<Claimed>(
      `UPDATE items i SET status = 'PROCESSING', seq = $2
        WHERE i.id = $1 AND i.status = 'QUEUED'
        RETURNING ${PICK_COLS}, i.xmin::text AS xmin`,
      [id, s.next_seq],
    )
    if (!u.rows[0]) throw new Error('claim lost row') // rollback ทั้งหมด seq ไม่ข้าม
    return u.rows[0]
  })
}

// ---------------------------------------------------------------- upstream_stats

/**
 * X-Upstream หลายที่อยู่: ตัวสุดท้ายคือผู้ตอบ ตัวก่อนหน้าคือล้มเหลว
 * ok=false (คำตอบไม่ใช่ 200): ทุกที่อยู่ล้มเหลว
 * รวมตามที่อยู่ก่อน แล้วเขียนเรียงตามชื่อ เพื่อไม่ให้ transaction ชนกันแบบ deadlock
 */
export function upstreamOutcomes(header: string | null, ok: boolean): Map<string, { answers: number; lastOk: boolean }> {
  const list = splitUpstream(header)
  const out = new Map<string, { answers: number; lastOk: boolean }>()
  list.forEach((addr, i) => {
    const success = ok && i === list.length - 1
    const cur = out.get(addr) ?? { answers: 0, lastOk: true }
    cur.answers += success ? 1 : 0
    cur.lastOk = success
    out.set(addr, cur)
  })
  return out
}

async function recordUpstream(c: PoolClient, header: string | null, ok: boolean): Promise<void> {
  const m = upstreamOutcomes(header, ok)
  for (const addr of [...m.keys()].sort()) {
    const o = m.get(addr)!
    await c.query(
      `INSERT INTO upstream_stats (upstream, answer_count, last_ok, last_answer_at)
       VALUES ($1, $2::bigint, $3::boolean, CASE WHEN $2::bigint > 0 THEN clock_timestamp() END)
       ON CONFLICT (upstream) DO UPDATE
          SET answer_count   = upstream_stats.answer_count + EXCLUDED.answer_count,
              last_ok        = EXCLUDED.last_ok,
              last_answer_at = COALESCE(EXCLUDED.last_answer_at, upstream_stats.last_answer_at)`,
      [addr, o.answers, o.lastOk],
    )
  }
}

// ---------------------------------------------------------------- worker (G5)

class Stale extends Error {}

/** ล็อกแถวและตรวจว่ายังเป็นแถวที่ worker ถืออยู่ · ไม่ใช่ → Stale (ทิ้งผล) */
async function lockOwn(c: PoolClient, id: string, xmin: string): Promise<void> {
  const r = await c.query(
    `SELECT 1 FROM items WHERE id = $1 AND status = 'PROCESSING' AND xmin::text = $2 FOR UPDATE`,
    [id, xmin],
  )
  if (!r.rowCount) throw new Stale()
}

async function markAttempt(it: Claimed, attempt: number): Promise<string> {
  return tx(async (c) => {
    await lockOwn(c, it.id, it.xmin)
    const r = await c.query<{ xmin: string }>(
      `UPDATE items SET attempts = $2 WHERE id = $1 RETURNING xmin::text AS xmin`,
      [it.id, attempt],
    )
    return r.rows[0].xmin
  })
}

async function recordFailure(it: Claimed, r: ModelResult & { ok: false }): Promise<string> {
  return tx(async (c) => {
    await lockOwn(c, it.id, it.xmin)
    await recordUpstream(c, r.upstream, false)
    const u = await c.query<{ xmin: string }>(
      `UPDATE items SET upstream = $2, request_id = $3, error = $4 WHERE id = $1 RETURNING xmin::text AS xmin`,
      [it.id, r.upstream, r.requestId, r.error],
    )
    return u.rows[0].xmin
  })
}

async function finishOk(it: Claimed, r: ModelResult & { ok: true }): Promise<void> {
  const answer: Answer = r.answer
  const status = evaluateStatus(answer, { width: it.width, height: it.height })
  await tx(async (c) => {
    await lockOwn(c, it.id, it.xmin)
    await recordUpstream(c, r.upstream, true)
    await c.query(
      `UPDATE items
          SET status = $2, original_status = $2, raw = $3::jsonb, answer = $4::jsonb,
              upstream = $5, request_id = $6, error = NULL, finished_at = clock_timestamp()
        WHERE id = $1`,
      [it.id, status, JSON.stringify(r.raw), JSON.stringify(answer), r.upstream, r.requestId],
    )
  })
}

async function finishError(it: Claimed, last: (ModelResult & { ok: false }) | null): Promise<void> {
  await tx(async (c) => {
    await lockOwn(c, it.id, it.xmin)
    if (last) await recordUpstream(c, last.upstream, false)
    await c.query(
      `UPDATE items
          SET status = 'ERROR', original_status = 'ERROR', finished_at = clock_timestamp(),
              upstream = COALESCE($2, upstream), request_id = COALESCE($3, request_id),
              error = COALESCE($4, error, 'ล้มเหลวครบ ${MAX_ATTEMPTS} ครั้ง')
        WHERE id = $1`,
      [it.id, last?.upstream ?? null, last?.requestId ?? null, last?.error ?? null],
    )
  })
}

async function work(it: Claimed, signal: AbortSignal): Promise<void> {
  try {
    if (it.attempts >= MAX_ATTEMPTS) {
      // ส่งครบแล้วก่อนรีสตาร์ท แต่ผลหาย → ห้ามส่งเกิน 3 ครั้ง
      await finishError(it, null)
      return
    }
    const img = await pool.query<{ image: Buffer | null }>(`SELECT image FROM items WHERE id = $1`, [it.id])
    const image = img.rows[0]?.image
    if (!img.rowCount) throw new Stale()

    let last: (ModelResult & { ok: false }) | null = null
    for (let attempt = it.attempts + 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (signal.aborted) return
      it.xmin = await markAttempt(it, attempt) // บันทึกก่อนส่ง
      const r: ModelResult = image
        ? await callModel({ name: it.name, image }, attempt, signal)
        : { ok: false, error: 'no image', upstream: null, requestId: null }
      if (signal.aborted) return // ถูกยกเลิกเพราะ reset/หยุด: ไม่บันทึกอะไร
      if (r.ok) {
        await finishOk(it, r)
        return
      }
      last = r
      if (attempt >= MAX_ATTEMPTS) break
      it.xmin = await recordFailure(it, r)
      await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 1000, signal)
    }
    if (signal.aborted) return
    await finishError(it, last)
  } catch (e) {
    if (e instanceof Stale || signal.aborted) return
    // ฐานข้อมูลล้มระหว่างทาง: แถวยังเป็น PROCESSING และจะถูกหยิบต่อจาก attempts เดิม
    console.error('dispatcher worker error', (e as Error)?.message ?? e)
    await sleep(ERROR_BACKOFF_MS)
  }
}

function spawn(it: Claimed): void {
  const ctrl = new AbortController()
  const w: Worker = { id: it.id, ctrl, done: Promise.resolve() }
  S.workers.set(it.id, w)
  w.done = work(it, ctrl.signal).finally(() => {
    if (S.workers.get(it.id) === w) S.workers.delete(it.id)
    kickDispatcher()
  })
}

// ---------------------------------------------------------------- loop

async function fillSlots(): Promise<boolean> {
  let claimed = false
  while (S.holds === 0 && S.workers.size < concurrency()) {
    const it = await claimOne()
    if (!it) break
    if (S.holds > 0) {
      // reset เริ่มระหว่างหยิบ: ปล่อยไว้เป็น PROCESSING ให้หยิบต่อทีหลัง (หรือถูกล้างไปกับ reset)
      break
    }
    spawn(it)
    claimed = true
  }
  return claimed
}

async function loop(): Promise<void> {
  for (;;) {
    let delay = POLL_MS
    if (S.holds === 0) {
      const p = fillSlots()
      S.claiming = p.then(
        () => undefined,
        () => undefined,
      )
      try {
        await p
      } catch (e) {
        console.error('dispatcher claim error', (e as Error)?.message ?? e)
        delay = ERROR_BACKOFF_MS
      } finally {
        S.claiming = null
      }
    }
    await idle(delay)
  }
}

/** เริ่ม Dispatcher 1 ครั้งต่อ process (เรียกซ้ำได้) */
export function startDispatcher(): void {
  if (S.started) return
  S.started = true
  void loop().catch((e) => {
    console.error('dispatcher stopped', e)
    S.started = false
  })
}

/**
 * สำหรับ POST /api/test/reset: หยุดหยิบงาน ยกเลิกคำขอที่ค้าง รอ worker ทุกตัวออก
 * แล้วจึงเรียก fn (เช่นล้างตารางและตั้ง dispatcher_state ใหม่) จากนั้นเปิดหยิบงานต่อ
 * worker ที่ถูกยกเลิกจะไม่เขียนผลใด ๆ และไม่แตะ upstream_stats
 */
export async function withDispatcherStopped<T>(fn: () => Promise<T>): Promise<T> {
  S.holds++
  try {
    if (S.claiming) await S.claiming
    const ws = [...S.workers.values()]
    for (const w of ws) w.ctrl.abort()
    await Promise.all(ws.map((w) => w.done))
    S.epoch++
    return await fn()
  } finally {
    S.holds--
    kickDispatcher()
  }
}

/** จำนวนรายการที่กำลังเรียกโมเดลอยู่ใน process นี้ */
export function dispatcherInFlight(): number {
  return S.workers.size
}
