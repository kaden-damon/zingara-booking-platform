import {auditVenues} from './staff';
import {requireGrantOwner} from './scam-access';
import {expectInput,validDate,type Access} from './access';
import {audit,atomic,db} from './db';
import type {Actor,Venue} from './common';
import {securityAlertSql as alerts} from './security-alerts';

const location="json_extract(e.data,'$.atVenue')";
const outcome=`CASE WHEN e.action IN ('auth.rate-limit','report.blocked','booking.potential-duplicate-prevented') THEN 'blocked'
    WHEN e.action IN ('report.failed','checkout.failed') THEN 'failed' ELSE 'success' END`;
const category="substr(e.action,1,instr(e.action||'.','.')-1)";
export type EventFilters=Partial<Record<'action'|'actor'|'category'|'reference'|'venue'|'outcome'|'from'|'to'|'older'|'q',string>>;
type Event={id:number;created:string;action:string;actor:string;venue:Venue|null;target:string;category:string;outcome:string;
  beforeBalance:number|null;afterBalance:number|null;amount:number|null;fee:number|null;refund:number|null;forfeited:number|null;
  alert:number;ack:string|null;acknowledged:string|null};
export function auditLog(actor:Actor,filters:EventFilters){
  const scope=auditVenues(actor);
  expectInput(scope.length,'Audit Trail access is restricted.',403);
  const platform=actor.role==='owner'&&actor.id==='owner';
  const args:(string|number)[]=[],where:string[]=[];
  const add=(condition:string,arg:string|number)=>{where.push(condition);args.push(arg)};
  if(!platform)add(location+' IN (SELECT value FROM json_each(?))',JSON.stringify(scope));
  const {action,category:area,reference,venue,actor:who,from,to,older,q}=filters;
  if(venue)add(location+'=?',venue);
  if(who)add('e.actor=?',who);
  if(reference)add('e.target=? COLLATE NOCASE',reference);
  if(action)add('e.action=?',action);
  if(area==='security-alerts')where.push('e.action IN '+alerts);
  else if(area)add(category+'=?',area);
  if(filters.outcome)add(outcome+'=?',filters.outcome);
  if(q)add("instr(lower(e.actor||' '||e.target||' '||e.action),lower(?))>0",q);
  if(from)add("e.created>=datetime(?,'-2 hours')",validDate(from)?from:'invalid');
  if(to)add("e.created<datetime(?,'+22 hours')",validDate(to)?to:'invalid');
  if(older)add('e.id<?',/^\d{1,15}$/.test(older)?Number(older):0);
  const rows=db().prepare(`SELECT e.id,e.created,e.action,e.actor,e.target,${location} venue,${outcome} outcome,${category} category,
    CASE WHEN e.action IN ('booking.manual-payment-corrected','booking.settled','booking.corporate-amend','booking.zone-change') THEN json_extract(e.data,'$.before.balance') END beforeBalance,
    CASE WHEN e.action IN ('booking.manual-payment-corrected','booking.settled','booking.corporate-amend','booking.zone-change') THEN json_extract(e.data,'$.after.balance') END afterBalance,
    CASE WHEN e.action IN ('booking.created','booking.settled') THEN json_extract(e.data,'$.paid') END amount,
    CASE WHEN e.action IN ('booking.created','booking.settled') THEN json_extract(e.data,'$.fee') END fee,
    CASE WHEN e.action='booking.cancel' THEN json_extract(e.data,'$.refundable') END refund,
    CASE WHEN e.action='booking.cancel' THEN json_extract(e.data,'$.forfeited') END forfeited,
    e.action IN ${alerts} alert,a.actor ack,a.created acknowledged
    FROM events e LEFT JOIN events a ON a.action='security.acknowledged' AND a.target=cast(e.id AS text)
    ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY e.id DESC LIMIT 26`).all(...args) as unknown as Event[];
  return {rows:rows.slice(0,25),older:rows.length>25?String(rows[24].id):null,scope,platform};
}
export function acknowledge(access:Access,id:unknown){
  requireGrantOwner(access.user);
  expectInput(typeof id==='number'&&Number.isSafeInteger(id)&&id>0,'Choose a security event.');
  return atomic(()=>{
    const original=db().prepare('SELECT 1 FROM events WHERE id=? AND action IN '+alerts).get(id);
    expectInput(original,'Security event unavailable.',404);
    const previous=db().prepare("SELECT 1 FROM events WHERE target=? AND action='security.acknowledged'").get(String(id));
    if(!previous)audit(access.user.id,'security.acknowledged',String(id));
    return {acknowledged:true,replay:!!previous};
  },access.checkFresh);
}
