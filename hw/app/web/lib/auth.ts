import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { pool } from './db';
import { verifyPassword } from './password';

export type User = {
  id: number;
  username: string;
  role: 'staff' | 'reviewer' | 'admin';
  unit: 'U1' | 'U2' | null;
};

const COOKIE = 'hw_session';
const MAX_AGE = 60 * 60 * 12;

function secret(): string {
  return process.env.SESSION_SECRET || 'hw-local-only-session';
}
function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('hex');
}

export async function login(username: string, password: string): Promise<User | null> {
  if (typeof username !== 'string' || typeof password !== 'string') return null;
  const r = await pool.query(
    'SELECT id,username,password_hash,role,unit FROM users WHERE username=$1',
    [username],
  );
  const row = r.rows[0];
  if (!row) return null;
  if (!(await verifyPassword(password, row.password_hash))) return null;
  return { id: row.id, username: row.username, role: row.role, unit: row.unit };
}

export async function setSession(user: User): Promise<void> {
  const payload = `${user.id}.${Math.floor(Date.now() / 1000) + MAX_AGE}`;
  (await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE,
  });
}

export async function clearSession(): Promise<void> {
  (await cookies()).set(COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 });
}

export async function getUser(): Promise<User | null> {
  const v = (await cookies()).get(COOKIE)?.value;
  if (!v) return null;
  const parts = v.split('.');
  if (parts.length !== 3) return null;
  const [id, exp, sig] = parts;
  const want = Buffer.from(sign(`${id}.${exp}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (!/^\d+$/.test(id) || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return null;
  const r = await pool.query('SELECT id,username,role,unit FROM users WHERE id=$1', [Number(id)]);
  return (r.rows[0] as User | undefined) ?? null;
}

export function homeFor(role: User['role']): string {
  return role === 'staff' ? '/submit' : role === 'reviewer' ? '/results' : '/telemetry';
}
