import {returnTo} from './destination';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Actor } from './common';
import { localAuth, sessionCookie } from './auth-local';
import {requiresTerms} from './staff';
import {AuthError} from './auth-store';
export {AuthError};

export async function rawAccess() {
  const session = (await cookies()).get(sessionCookie)?.value;
  return session ? localAuth.access(session) : null;
}

export async function requestAccess(){
  const access=await rawAccess();
  if(!access||requiresTerms(access.user))return null;
  function checked(fresh:boolean){
    if(!access)throw new AuthError();
    if(fresh)access.checkFresh();else access.check();
    if(requiresTerms(access.user))throw new AuthError(403,'Accept the current platform terms.');
  }
  return {user:access.user,check:()=>checked(false),checkFresh:()=>checked(true)};
}

export async function actor():Promise<Actor|null> {
  return (await requestAccess())?.user ?? null;
}

export async function requireActor():Promise<Actor> {
  const current = (await rawAccess())?.user;
  if(current&&requiresTerms(current))redirect('/terms');
  if (!current) {
    const route=returnTo((await headers()).get('x-z2-route'));
    redirect(route.includes('?')||route==='/arrivals'?'/login?next='+encodeURIComponent(route):'/login');
  }
  return current;
}
