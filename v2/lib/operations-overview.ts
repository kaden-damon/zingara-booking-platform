import {isExactBookingReferenceSearch} from '@/lib/adminBookingList';
import {countUniqueActiveStaff,platformPresenceActiveWindowMs} from '@/lib/platformPresence';
import {adminRoleLabels} from '@/lib/zingaraAccess';
import {expectInput,RequestError} from './access';
import {requireGrantOwner} from './scam-access';
import {idleTtl} from './auth-store';
import {staffAuthority,requiresTerms} from './staff';
import {maintenanceState} from './maintenance';
import {db} from './db';
import {venues,type Actor,type Venue} from './common';

export const periods={today:'Today','24h':'Last 24 hours','7d':'7 days','30d':'30 days'};
type Params=Record<string,string|string[]|undefined>;
const asSql=(stamp:number)=>new Date(stamp).toISOString().slice(0,19).replace('T',' ');
function scope(params:Params,now:number){
  const {period='today',booking=''}=params;
  expectInput(typeof period==='string'&&Object.hasOwn(periods,period)&&typeof booking==='string'&&
    booking.length<=80&&(!booking.trim()||isExactBookingReferenceSearch(booking)),'Choose a period and enter a complete booking reference.');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg'}).format(now);
  const since=period==='today'?Date.parse(today+'T00:00:00+02:00'):now-({'24h':1,'7d':7,'30d':30})[period as '24h'|'7d'|'30d']*86400000;
  return {period:period as keyof typeof periods,booking:booking.trim().toUpperCase(),since:asSql(since),until:asSql(now)};
}
type Scope=ReturnType<typeof scope>;
type Installed=Set<string>;

// Local sessions expose a throttled last request, not a presence heartbeat.
// Only the latest request of each still-authorised identity is shown.
function staffActivity(tables:Installed,now:number){
  if(!tables.has('auth_sessions')||!tables.has('auth_accounts'))return null;
  const candidates=db().prepare(`SELECT a.id,a.role,a.name,max(s.seen) seen FROM auth_sessions s
    JOIN auth_accounts a ON a.id=s.actor AND a.enabled=1 AND a.factor IS NOT NULL
    WHERE s.expires>? AND s.seen>? AND s.seen<=? GROUP BY a.id ORDER BY seen DESC,a.id`)
    .all(now,now-Math.min(idleTtl,platformPresenceActiveWindowMs),now);
  const staff=candidates.flatMap(row=>{
    const user:Actor={id:String(row.id),name:String(row.name),role:row.role as Actor['role']};
    const authority=staffAuthority(user);
    if(!authority?.venues.length||requiresTerms(user))return [];
    return [{id:user.id,name:user.name,role:user.role==='owner'?'Owner':adminRoleLabels[authority.role],
      assigned:authority.venues.map(v=>venues[v as Venue]),seen:new Date(Number(row.seen)).toISOString()}];
  });
  const count=countUniqueActiveStaff(staff.map(row=>({session_type:'staff',staff_profile_id:row.id})));
  return {count,staff:staff.map(({name,role,assigned,seen})=>({name,role,assigned,seen}))};
}

// Same full-register predicates as platform_operations_payment_evidence.
// The dated checkout list below is a separate, bounded view.
const outstanding=`b.archived=0 AND b.status IN ('new','confirmed','pending_payment','checked_in') AND b.total>b.paid`;
const windowOpen=`b.archived=0 AND b.status IN ('new','pending_payment') AND b.total>b.paid`;
function payments(tables:Installed,now:number){
  const store=db();
  const debts=store.prepare(`SELECT count(*) n,count(*) FILTER(WHERE b.imported=1) imported
    FROM bookings b WHERE ${outstanding}`).get()!;
  const windows=tables.has('checkout_holds')&&tables.has('checkout_decisions')?store.prepare(`SELECT
      count(*) FILTER(WHERE ${windowOpen} AND h.expires>?) open,
      count(*) FILTER(WHERE ${windowOpen} AND d.outcome IS NULL AND h.expires<=?) elapsed,
      count(*) FILTER(WHERE ${windowOpen} AND d.outcome='approved') unfulfilled,
      count(*) FILTER(WHERE d.outcome='expired') expired
    FROM checkout_holds h JOIN bookings b ON b.id=h.booking_id
    LEFT JOIN checkout_decisions d ON d.booking_id=h.booking_id`).get(now,now):null;
  const links=tables.has('balance_links')?store.prepare(`SELECT count(*) n FROM balance_links l
    JOIN bookings b ON b.id=l.booking WHERE l.status='active' AND l.expires>? AND ${outstanding}
    AND l.amount=b.balance AND l.paid=b.paid AND l.total=b.total`).get(now):null;
  return {outstandingBookings:Number(debts.n),imported:Number(debts.imported),
    activeWindows:windows?Number(windows.open):null,overdue:windows?Number(windows.elapsed):null,
    awaitingFulfilment:windows?Number(windows.unfulfilled):null,expiredHolds:windows?Number(windows.expired):null,
    activeLinks:links?Number(links.n):null,payfastInProgress:null,awaitingProviderConfirmation:null,
    receivedItnsPending:null,pendingPreparations24h:null};
}

function milestones(tables:Installed,{since,until,booking}:Scope){
  const decisions=tables.has('checkout_decisions')&&tables.has('checkout_holds');
  const deliveries=tables.has('message_deliveries');
  const issued=tables.has('admission_tickets');
  const rows=db().prepare(`SELECT b.id,b.ref,b.created,b.payment,s.venue,
    ${decisions?'h.expires,d.outcome':'NULL expires,NULL outcome'},
    (SELECT count(*) FROM receipts r WHERE r.booking_id=b.id AND r.status IN ('fully_paid','deposit_paid') AND r.amount>0) receipts,
    ${issued?`(SELECT count(*) FROM tickets t JOIN admission_tickets a ON a.ticket=t.id
      WHERE t.booking_id=b.id AND a.show_id=b.show_id AND t.status='valid')`:'NULL'} issued,
    ${deliveries?`(SELECT m.state FROM outbox o JOIN message_deliveries m ON m.outbox_id=o.id
      WHERE o.booking_id=b.id AND m.ref=b.ref AND o.topic='booking-confirmation' AND m.topic=o.topic
      ORDER BY o.id DESC LIMIT 1)`:'NULL'} confirmation
    FROM bookings b JOIN shows s ON s.id=b.show_id
    ${decisions?'LEFT JOIN checkout_holds h ON h.booking_id=b.id LEFT JOIN checkout_decisions d ON d.booking_id=b.id':''}
    WHERE b.imported=0 AND b.source='online' AND b.created BETWEEN ? AND ?
      AND (?='' OR b.ref=?) ORDER BY b.created DESC,b.id DESC LIMIT 50`)
    .all(since,until,booking,booking);
  return rows.map(row=>({reference:String(row.ref),created:String(row.created),venue:venues[row.venue as Venue],
    payment:String(row.payment),expires:row.expires?new Date(Number(row.expires)).toISOString():null,
    decision:row.outcome?String(row.outcome):null,receipts:Number(row.receipts),
    issued:row.issued===null?null:Number(row.issued),confirmation:row.confirmation?String(row.confirmation):null}));
}

function backlog(tables:Installed){
  const store=db();
  const count=(table:string,query:string)=>tables.has(table)?Number(store.prepare(query).get()!.n):null;
  const deliveries=tables.has('message_deliveries')?store.prepare(`SELECT
      count(*) FILTER(WHERE d.outbox_id IS NULL) pending,count(*) FILTER(WHERE d.state='failed') failed,
      count(*) FILTER(WHERE d.state='delivered') delivered,count(*) FILTER(WHERE d.state='suppressed') suppressed
    FROM outbox o LEFT JOIN message_deliveries d ON d.outbox_id=o.id`).get():null;
  return {
    messages:deliveries?{pending:Number(deliveries.pending),failed:Number(deliveries.failed),
      delivered:Number(deliveries.delivered),suppressed:Number(deliveries.suppressed)}:null,
    newEnquiries:count('maintenance_enquiries',"SELECT count(*) n FROM maintenance_enquiries WHERE status='new'"),
    issues:count('issue_changes',`SELECT count(*) n FROM issue_changes c WHERE json_extract(c.data,'$.status')<>'completed'
        AND c.revision=(SELECT max(revision) FROM issue_changes WHERE id=c.id)`),
    refundCases:count('cancellations',`SELECT count(*) n FROM cancellations WHERE json_extract(policy,'$.manualRefundRequired')=1`),
  };
}
function maintenance(){
  try{
    const {revision,config}=maintenanceState();
    return {revision,staff:config.staff.enabled,public:config.public.enabled,scope:config.public.scope};
  }catch(error){
    if(error instanceof RequestError)return null;
    throw error;
  }
}
function diagnostics({since,until}:Scope,now:number){
  const store=db();
  const events=store.prepare(`SELECT count(*) FILTER(WHERE action='checkout.failed') checkout,
      count(*) FILTER(WHERE action='report.failed') reports,count(*) FILTER(WHERE action='report.blocked') blocked,
      count(*) FILTER(WHERE action='auth.rate-limit') limited
    FROM events WHERE created BETWEEN ? AND ?`).get(since,until)!;
  const lock=store.prepare(`SELECT action,json_extract(data,'$.expires') expires FROM events
    WHERE target='analytics-heavy-report' AND action IN ('report.started','report.failed','report.finished') ORDER BY id DESC LIMIT 1`).get();
  return {checkoutFailures:Number(events.checkout),reportFailures:Number(events.reports),busyReports:Number(events.blocked),
    rateLimits:Number(events.limited),foreignKeys:store.prepare('PRAGMA foreign_keys').get()?.foreign_keys===1,
    lastReport:lock?.action==='report.started'?(Number(lock.expires)>now?'Lease active':'Lease expired'):
      lock?.action==='report.failed'?'Failed':lock?.action==='report.finished'?'Finished':null};
}

export function operationsOverview(user:Actor,params:Params={},now=Date.now()){
  requireGrantOwner(user);
  const range=scope(params,now);
  // Use the same deferred read transaction as the calendar and manifest.
  // Viewing diagnostics must not reserve a writer or advance a workflow.
  const started=performance.now(),store=db();
  store.exec('BEGIN');
  try{
    const tables=new Set(db().prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(t=>String(t.name)));
    const data={staff:staffActivity(tables,now),payment:payments(tables,now),milestones:milestones(tables,range),
      queue:backlog(tables),maintenance:maintenance(),health:diagnostics(range,now)};
    store.exec('COMMIT');
    return {...data,asAt:new Date(now).toISOString(),elapsedMs:Math.round((performance.now()-started)*10)/10,
      anonymousJourneys:null,publicGuests:null,period:range.period,booking:range.booking};
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}
