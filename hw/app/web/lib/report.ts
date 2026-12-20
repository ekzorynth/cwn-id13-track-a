import { isRed, okRateTenths, type FinalStatus } from './rules'

// สูตร G9 และ G10 อยู่ใน rules.ts · ส่งต่อจากที่นี่ให้ผู้เรียกใช้ตาม CONTRACT
export { isRed, okRateTenths }

export type Unit = 'U1' | 'U2'
export const UNITS: readonly Unit[] = ['U1', 'U2']

export type Row = {
  date: string
  unit: Unit
  total: number
  ok: number
  warn: number
  alert: number
  invalid: number
  error: number
  /** หน่วย 0.1 · null = NA */
  okRateTenths: number | null
  /** ข้อความที่แสดง เช่น `90.0` หรือ `NA` */
  okRate: string
  red: boolean
}

export type StatusCount = { unit: string; status: FinalStatus; n: number }

export function formatRate(t: number | null): string {
  if (t === null) return 'NA'
  return `${Math.floor(t / 10)}.${t % 10}`
}

/** วันนี้ตาม Asia/Bangkok (UTC+7 ไม่มีเวลาออมแสง) รูปแบบ YYYY-MM-DD */
export function bangkokToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)
}

/** รับเฉพาะ YYYY-MM-DD ที่มีอยู่จริงในปฏิทิน */
export function isValidDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001') return false
  const parsed = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

/** รวมจำนวนต่อสถานะเป็นแถวรายงาน คืน U1 และ U2 เสมอแม้ไม่มีข้อมูล */
export function buildRows(date: string, counts: StatusCount[]): Row[] {
  return UNITS.map((unit) => {
    const count = (status: FinalStatus) =>
      counts.reduce((sum, c) => (c.unit === unit && c.status === status ? sum + c.n : sum), 0)
    const ok = count('OK')
    const warn = count('WARN')
    const alert = count('ALERT')
    const invalid = count('INVALID')
    const error = count('ERROR')
    const rate = okRateTenths(ok, warn, alert)
    return {
      date,
      unit,
      total: ok + warn + alert + invalid + error,
      ok,
      warn,
      alert,
      invalid,
      error,
      okRateTenths: rate,
      okRate: formatRate(rate),
      red: isRed(rate),
    }
  })
}

/** รายงานของวันที่ส่งตาม Asia/Bangkok ใช้สถานะหลังแก้ นับเฉพาะรายการที่ได้สถานะสุดท้าย */
export async function getDailyReport(date: string): Promise<Row[]> {
  if (!isValidDate(date)) throw new RangeError('รูปแบบวันที่ไม่ถูกต้อง')
  // โหลดเมื่อใช้ เพื่อให้ทดสอบฟังก์ชันอื่นในไฟล์นี้ได้โดยไม่มีฐานข้อมูล
  const { pool } = await import('./db')
  const { rows } = await pool.query<StatusCount>(
    `SELECT b.unit, i.status, count(*)::int AS n
       FROM items i
       JOIN batches b ON b.id = i.batch_id
      WHERE b.submitted_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Bangkok'
        AND b.submitted_at < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok'
        AND i.status IN ('OK', 'WARN', 'ALERT', 'INVALID', 'ERROR')
      GROUP BY b.unit, i.status`,
    [date],
  )
  return buildRows(date, rows)
}

/** G11: ไม่มี BOM ขึ้นบรรทัดใหม่ด้วย \n */
export function toCsv(rows: Row[]): string {
  const lines = rows.map((r) =>
    [r.date, r.unit, r.total, r.ok, r.warn, r.alert, r.invalid, r.error, r.okRate].join(','),
  )
  return ['date,unit,total,ok,warn,alert,invalid,error,ok_rate', ...lines].join('\n') + '\n'
}
