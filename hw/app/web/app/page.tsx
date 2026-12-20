import { redirect } from 'next/navigation';
import { getUser, homeFor, type User } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function Home() {
  let user: User | null = null;
  try {
    user = await getUser();
  } catch {
    user = null;
  }
  redirect(user ? homeFor(user.role) : '/login');
}
