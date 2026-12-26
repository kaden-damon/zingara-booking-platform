import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Actor } from './common';
import { localAuth, sessionCookie } from './auth-local';
export { AuthError } from './auth-store';

export async function requestAccess() {
  const session = (await cookies()).get(sessionCookie)?.value;
  return session ? localAuth.access(session) : null;
}

export async function actor():Promise<Actor|null> {
  return (await requestAccess())?.user ?? null;
}

export async function requireActor():Promise<Actor> {
  const current = await actor();
  if (!current) redirect('/login');
  return current;
}
