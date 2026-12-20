import { NextResponse } from 'next/server';
import { homeFor, login, setSession } from '@/lib/auth';
import { jsonError, readJson } from '../../_shared/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await readJson(req);
  const username = body?.username;
  const password = body?.password;
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return jsonError(401, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  }
  let user;
  try {
    user = await login(username, password);
  } catch {
    return jsonError(503, 'ระบบยังไม่พร้อม กรุณาลองใหม่อีกครั้ง');
  }
  if (!user) return jsonError(401, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  await setSession(user);
  return NextResponse.json({ home: homeFor(user.role) });
}
