import {maintenanceUnavailableResponse} from '@/lib/platformMaintenance';
import {assertStaffAvailable} from './maintenance';
import {RequestError,type Access} from './access';
import {returnTo} from './destination';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Actor } from './common';
import { localAuth, sessionCookie } from './auth-local';
import {requiresTerms} from './staff';
import {AuthError} from './auth-store';
export {AuthError};

export async function rawAccess(touch=true) {
  const session = (await cookies()).get(sessionCookie)?.value;
  return session ? localAuth.access(session,touch) : null;
}

export function passiveRequestAccess(){return accessForRequest(false)}
export function requestAccess(){return accessForRequest(true)}
async function accessForRequest(touch:boolean){
  const access=await rawAccess(touch);
  if(!access||requiresTerms(access.user))return null;
  function checked(fresh:boolean){
    if(!access)throw new AuthError();
    if(fresh)access.checkFresh();else access.check();
    if(requiresTerms(access.user))throw new AuthError(403,'Accept the current platform terms.');
  }
  return {user:access.user,check:()=>checked(false),checkFresh:()=>checked(true)};
}

// Only staff operations use this path. Authentication, guest access and
// safety-critical account recovery must remain available during a staff pause.
export async function staffRequestAccess(request:Request):Promise<Access|Response|null>{
  const access=await requestAccess();
  if(!access||request.method==='GET'||request.method==='HEAD')return access;
  const guard=()=>{
    try{assertStaffAvailable(access.user)}
    catch(e){throw new AuthError(503,e instanceof RequestError?e.message:'Staff operations are temporarily unavailable.')}
  };
  try{guard()}catch(e){return maintenanceUnavailableResponse((e as AuthError).message,'staff')}
  return {user:access.user,check(){access.check();guard()},checkFresh(){access.checkFresh();guard()}};
}

export async function actor():Promise<Actor|null> {
  return (await requestAccess())?.user ?? null;
}

// Only carry the proxy's allowlisted route through login and reauthentication.
export async function signInPath(reauth=false){
  const route=returnTo((await headers()).get('x-z2-route'));
  const query=new URLSearchParams();
  if(reauth)query.set('reauth','1');
  if(route!=='/')query.set('next',route);
  return '/login'+(query.size?'?'+query:'');
}

export async function requireActor():Promise<Actor> {
  const current = (await rawAccess())?.user;
  if(current&&requiresTerms(current))redirect('/terms');
  if (!current)redirect(await signInPath());
  return current;
}
