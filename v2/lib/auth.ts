import {returnTo} from './destination';
import { cookies, headers } from 'next/headers';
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
  if (!current) {
    const route=returnTo((await headers()).get('x-z2-route'));
    redirect(route.includes('?')||route==='/arrivals'?'/login?next='+encodeURIComponent(route):'/login');
  }
  return current;
}
