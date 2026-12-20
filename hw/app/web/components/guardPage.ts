// ตรวจสิทธิ์ของหน้าเว็บที่เซิร์ฟเวอร์ (G12) · ไม่ล็อกอินหรือไม่มีสิทธิ์ → redirect('/login')
import { redirect } from 'next/navigation';
import { getUser, type User } from '@/lib/auth';

export async function requirePageRole(roles: ReadonlyArray<User['role']>): Promise<User> {
  let user: User | null = null;
  try {
    user = await getUser();
  } catch {
    user = null;
  }
  if (!user || !roles.includes(user.role)) redirect('/login');
  return user;
}
