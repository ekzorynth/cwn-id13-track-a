// ตัวช่วยร่วมของทุก route ใน app/api (ไม่ใช่ route เพราะไม่ได้ชื่อ route.ts)
// ตรวจสิทธิ์ที่เซิร์ฟเวอร์เสมอ (G12): ไม่ล็อกอิน → 401 · ไม่มีสิทธิ์ → 403
import { NextResponse } from 'next/server';
import { getUser, type User } from '@/lib/auth';

export function jsonError(status: number, error: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ error }, { status, headers });
}

export async function requireRole(
  roles: ReadonlyArray<User['role']>,
): Promise<{ user: User; res?: undefined } | { user?: undefined; res: NextResponse }> {
  let user: User | null;
  try {
    user = await getUser();
  } catch {
    return { res: jsonError(503, 'ระบบยังไม่พร้อม กรุณาลองใหม่อีกครั้ง') };
  }
  if (!user) return { res: jsonError(401, 'กรุณาเข้าสู่ระบบ') };
  if (!roles.includes(user.role)) return { res: jsonError(403, 'ไม่มีสิทธิ์ใช้งานส่วนนี้') };
  return { user };
}

/** API ทดสอบ: ปิดอยู่ → 404 · key ผิด → 403 · ผ่าน → null */
export function checkTestKey(req: Request): NextResponse | null {
  if (process.env.ENABLE_TEST_API !== '1') return jsonError(404, 'ไม่พบ');
  const want = process.env.TEST_KEY || 'hw-test-key';
  if (req.headers.get('x-test-key') !== want) return jsonError(403, 'คีย์ทดสอบไม่ถูกต้อง');
  return null;
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await req.json();
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
