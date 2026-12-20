// กติกา R1–R4 และ G1–G10 ทั้งหมดอยู่ในไฟล์นี้ไฟล์เดียว · ไม่มี I/O และไม่พึ่งฐานข้อมูล
// ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น: client component ให้ import ได้เฉพาะ type

export type Status = 'OK' | 'WARN' | 'ALERT' | 'INVALID'
export type FinalStatus = Status | 'ERROR'
export type Answer = { car: number; bus: number; truck: number }

/** G7: เรียงจากรุนแรงที่สุดไปน้อยที่สุด */
export const STATUS_PRIORITY: readonly Status[] = ['INVALID', 'ALERT', 'WARN', 'OK']

/** G1 */
export const MAX_BATCH_ITEMS = 30
/** G2: 5 MB พอดียังรับ */
export const MAX_FILE_BYTES = 5_242_880
/** G3 */
export const MAX_URGENT_ITEMS = 5
/** G4: เมื่อมีงานปกติรอ ด่วนติดกันได้ไม่เกินค่านี้ */
export const URGENT_STREAK_LIMIT = 4
/** G5: จำนวนครั้งที่ส่งรวมทั้งหมด */
export const MAX_ATTEMPTS = 3
/** G6 */
export const PENDING_LIMIT = 200
/** G8 */
export const MIN_REASON_CHARS = 10
/** G10: 70.0 ในหน่วย 0.1 */
export const RED_BELOW_TENTHS = 700

// อ่าน env ทุกครั้งที่เรียก ไม่เก็บค่าไว้ตอนโหลดโมดูล
const bugMode = (): boolean => process.env.BUG_MODE === '1'

/** G7: สถานะที่รุนแรงที่สุดในรายการ (รายการว่าง = OK) */
export function worst(list: Status[]): Status {
  return STATUS_PRIORITY.find((s) => list.includes(s)) ?? 'OK'
}

/** R1–R4 แล้วรวมด้วย G7 · เทียบร้อยละด้วยจำนวนเต็ม */
export function evaluateStatus(
  answer: Answer,
  image: { width: number; height: number },
): Status {
  const bug = bugMode()
  const heavy = answer.bus + answer.truck
  const total = answer.car + heavy
  const found: Status[] = []

  // R1 ความหนาแน่น
  if (total >= 31) found.push('ALERT')
  else if (total >= 16) found.push('WARN')

  // R2 สัดส่วนรถใหญ่เกิน 40%
  const heavyScaled = heavy * 100
  const heavyLine = 40 * total
  if (total >= 1 && (bug ? heavyScaled >= heavyLine : heavyScaled > heavyLine)) found.push('WARN')

  // R3 รถบรรทุกกีดขวาง
  if (answer.truck >= (bug ? 9 : 8)) found.push('ALERT')

  // R4 ภาพเล็กเกิน
  if (Math.min(image.width, image.height) < (bug ? 321 : 320)) found.push('INVALID')

  return worst(found)
}

/** G1 และ G3: คืนข้อความไทยเมื่อผิด หรือ null เมื่อผ่าน */
export function checkBatch(count: number, urgent: boolean): string | null {
  if (count < 1) return 'กรุณาเลือกภาพอย่างน้อย 1 ภาพ'
  if (count > MAX_BATCH_ITEMS) {
    return `ส่งได้ไม่เกินชุดละ ${MAX_BATCH_ITEMS} ภาพ (ชุดนี้มี ${count} ภาพ)`
  }
  if (urgent && count > MAX_URGENT_ITEMS) {
    return `ชุดด่วนส่งได้ไม่เกิน ${MAX_URGENT_ITEMS} ภาพ (ชุดนี้มี ${count} ภาพ)`
  }
  return null
}

/** G6: pending = รายการปกติที่ QUEUED + PROCESSING ทั้งระบบ · ห้ามเรียกกับชุดด่วน */
export function admitNormal(
  pending: number,
  n: number,
): { ok: true } | { ok: false; retryAfter: number } {
  const over = pending + n - PENDING_LIMIT
  if (over <= 0) return { ok: true }
  return { ok: false, retryAfter: Math.max(60, Math.ceil(over / 8) * 60) }
}

/** G4: true = หยิบงานด่วน · false = หยิบงานปกติ (ผู้เรียกต้องแน่ใจว่ามีงานรอ) */
export function pickUrgent(state: {
  urgentStreak: number
  hasUrgent: boolean
  hasNormal: boolean
}): boolean {
  return state.hasUrgent && (state.urgentStreak < URGENT_STREAK_LIMIT || !state.hasNormal)
}

/** G8: นับ Unicode code point หลังตัดช่องว่างหัวท้าย */
export function checkReason(reason: string): string | null {
  const length = Array.from(reason.trim()).length
  if (length >= MIN_REASON_CHARS) return null
  return `กรุณาระบุเหตุผลอย่างน้อย ${MIN_REASON_CHARS} ตัวอักษร (ตอนนี้ ${length} ตัวอักษร)`
}

/** G9: อัตราปกติเป็นจำนวนเต็มหน่วย 0.1 ปัดครึ่งขึ้น · ตัวหาร 0 → null */
export function okRateTenths(ok: number, warn: number, alert: number): number | null {
  const total = ok + warn + alert
  if (total === 0) return null
  const numerator = 2000 * ok + total
  const denominator = 2 * total
  return (numerator - (numerator % denominator)) / denominator
}

/** G10: เทียบหลังปัดแล้ว · ไม่มีอัตรา (NA) ไม่แดง */
export function isRed(tenths: number | null): boolean {
  return tenths !== null && tenths < RED_BELOW_TENTHS
}
