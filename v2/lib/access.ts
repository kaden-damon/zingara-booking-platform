import {AuthError} from './auth-store';
import type {Actor} from './common';

export type Access={user:Actor;check:()=>void;checkFresh:()=>void};

export function owner(user:Actor) {
  if(user.role!=='owner')throw new AuthError(403,'Owner access required.');
}
export class RequestError extends Error {
  constructor(message:string,public status=400){super(message)}
}
export function expectInput(condition:unknown,message:string,status=400):asserts condition{
  if(!condition)throw new RequestError(message,status);
}
export function failure(error:unknown) {
  if(error instanceof AuthError||error instanceof RequestError)
    return Response.json({error:error.message},{status:error.status});
  return Response.json({error:'The operation could not be confirmed. Check the saved record before retrying.'},{status:503});
}
export function validDate(day:string){
  return /^\d{4}-\d{2}-\d{2}$/.test(day)&&!Number.isNaN(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
}
export const todaySA=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg'}).format(new Date());
