import {expectInput} from './access';
import {settings} from './availability';
import {db} from './db';
import type {Venue} from './common';

export type Followup={revision:number;enabled:boolean;durationDays:number;reminderDaysBefore:number};
export function validateFollowup(value:Followup){
  expectInput(typeof value.enabled==='boolean'&&Number.isSafeInteger(value.durationDays)&&value.durationDays>=1&&value.durationDays<=90&&
    Number.isSafeInteger(value.reminderDaysBefore)&&value.reminderDaysBefore>=0&&value.reminderDaysBefore<value.durationDays,
    'Choose 1 to 90 days and a shorter reminder interval.');
}
export function followupRule(venue:Venue){
  const row=db().prepare("SELECT data FROM events WHERE action='notification.corporate-schedule' AND target=? ORDER BY id DESC LIMIT 1").get(venue);
  const rule:Followup=row?JSON.parse(String(row.data)):{revision:0,...settings().operationalSettings.corporatePaymentHolds[venue]};
  validateFollowup(rule);
  return rule;
}

// Freeze the trigger's prospective dates and account generation in the
// original contract. Neither a settings edit nor a restart re-dates a booking.
export function prospectiveFollowup(creator:string,show:{venue:Venue;date:string;time:string},now:number){
  const store=db();
  const account=store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='auth_accounts'").get()&&
    store.prepare('SELECT version FROM auth_accounts WHERE id=? AND factor IS NOT NULL AND enabled=1').get(creator);
  const creatorVersion=account?Number(account.version):null;
  const {revision,enabled,durationDays,reminderDaysBefore}=followupRule(show.venue);
  const deadline=Math.min(now+durationDays*86400000,Date.parse(show.date+'T'+show.time+'+02:00'));
  const reminder=Math.max(now,deadline-reminderDaysBefore*86400000);
  return {creatorVersion,followup:enabled&&account&&Number.isFinite(deadline)?{deadline,reminder,revision}:null};
}
