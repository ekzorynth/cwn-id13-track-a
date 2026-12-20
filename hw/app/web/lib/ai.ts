// ตัวเรียกโมเดลผ่าน NGINX ตาม docs/DESIGN.md หัวข้อ 5 · ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น
import type { Answer } from './rules'

export const AI_TIMEOUT_MS = 60_000

export type ModelItem = { name: string; image: Buffer }

export type ModelResult =
  | { ok: true; raw: unknown; answer: Answer; upstream: string | null; requestId: string | null }
  | { ok: false; error: string; upstream: string | null; requestId: string | null }

const CLASSES = ['car', 'bus', 'truck'] as const

function envNumber(name: string, fallback: number): number {
  const v = Number(process.env[name])
  return Number.isFinite(v) && process.env[name] !== '' && process.env[name] !== undefined ? v : fallback
}

export function confThreshold(): number {
  return envNumber('CONF_THRESHOLD', 0.25)
}

export function imgsz(): number {
  return envNumber('IMGSZ', 640)
}

/** นับเฉพาะกรอบที่ conf ≥ threshold · คืน null เมื่อรูปแบบคำตอบผิด */
export function countBoxes(raw: unknown, threshold: number): Answer | null {
  if (!raw || typeof raw !== 'object') return null
  const boxes = (raw as { boxes?: unknown }).boxes
  if (!Array.isArray(boxes)) return null
  const answer: Answer = { car: 0, bus: 0, truck: 0 }
  for (const b of boxes) {
    if (!b || typeof b !== 'object') return null
    const { cls, conf } = b as { cls?: unknown; conf?: unknown }
    if (typeof conf !== 'number' || !Number.isFinite(conf)) return null
    if (typeof cls !== 'string' || !(CLASSES as readonly string[]).includes(cls)) continue
    if (conf >= threshold) answer[cls as keyof Answer] += 1
  }
  return answer
}

/**
 * แยก X-Upstream (รูปแบบ $upstream_addr) เป็นรายการที่อยู่ตามลำดับที่ NGINX ลอง
 * คั่นด้วย ", " และ " : " (internal redirect) · ตัวสุดท้ายคือผู้ตอบ
 */
export function splitUpstream(header: string | null): string[] {
  if (!header) return []
  return header
    .split(/\s*,\s*|\s+:\s+/)
    .map((s) => s.trim())
    .filter((s) => s !== '' && s !== '-')
}

function headerOrNull(h: Headers, name: string): string | null {
  const v = h.get(name)
  return v === null || v.trim() === '' ? null : v.trim()
}

/**
 * เรียก POST /v1/detect 1 ครั้ง · timeout 60 วินาที
 * signal (ไม่บังคับ) ใช้ยกเลิกจาก Dispatcher เช่นตอน reset
 */
export async function callModel(
  item: ModelItem,
  attempt: number,
  signal?: AbortSignal,
): Promise<ModelResult> {
  const base = (process.env.AI_BASE_URL || 'http://nginx:8080').replace(/\/+$/, '')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${process.env.AI_API_KEY ?? ''}`,
    'Content-Type': 'application/json',
  }
  if ((process.env.AI_MODE || 'mock') === 'mock') {
    headers['X-Item-Name'] = encodeURIComponent(item.name)
    headers['X-Attempt'] = String(attempt)
  }
  const threshold = confThreshold()
  const body = JSON.stringify({
    image_b64: item.image.toString('base64'),
    imgsz: imgsz(),
    conf_threshold: threshold,
  })

  const timeout = AbortSignal.timeout(AI_TIMEOUT_MS)
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout

  let res: Response
  try {
    res = await fetch(`${base}/v1/detect`, { method: 'POST', headers, body, signal: sig })
  } catch (e) {
    const error = timeout.aborted
      ? 'timeout 60s'
      : signal?.aborted
        ? 'aborted'
        : `connect: ${(e as Error)?.message ?? String(e)}`
    return { ok: false, error, upstream: null, requestId: null }
  }

  const upstream = headerOrNull(res.headers, 'x-upstream')
  const requestId = headerOrNull(res.headers, 'x-request-id')
  let text: string
  try {
    text = await res.text()
  } catch (e) {
    const error = timeout.aborted ? 'timeout 60s' : signal?.aborted ? 'aborted' : `read: ${(e as Error)?.message ?? String(e)}`
    return { ok: false, error, upstream, requestId }
  }
  if (res.status !== 200) {
    return { ok: false, error: `HTTP ${res.status}`, upstream, requestId }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'bad json', upstream, requestId }
  }
  const answer = countBoxes(raw, threshold)
  if (!answer) return { ok: false, error: 'bad response', upstream, requestId }
  return { ok: true, raw, answer, upstream, requestId }
}
