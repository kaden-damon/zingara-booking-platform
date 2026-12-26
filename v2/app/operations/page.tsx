import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canPreview} from '../../lib/scam-access';
import {db} from '../../lib/db';
import {RequestError} from '../../lib/access';
import {operationsOverview,periods} from '../../lib/operations-overview';
import s from './operations.module.css';

function dateTime(value:unknown){
 return new Date(String(value).includes('T')?String(value):String(value)+'Z').toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
}
const recorded=(value:number|null|undefined)=>value===null||value===undefined?'Not recorded':value.toLocaleString('en-ZA');
type Overview=ReturnType<typeof operationsOverview>;
function Evidence({overview,showHistory}:{overview:Overview;showHistory:boolean}){
  const {payment,staff,queue,health,maintenance,period,booking,milestones}=overview;
  return <>
    <section>
      <h2>Platform Overview</h2>
      <p>{dateTime(overview.asAt)} SAST · {recorded(payment.outstandingBookings)} outstanding bookings · {recorded(staff?.count)} recent staff accounts</p>
      <p>Anonymous visitors and public booking journeys are not measured.</p>
    </section>
    <div className={s.columns}>
      <div>
        <section><details>
          <summary><strong>Live Activity</strong></summary>
          <p>Distinct staff accounts with an authenticated request in the last three minutes. The venue labels show access scope.</p>
          {staff===null?<p>Staff activity unavailable.</p>:!staff.count?<p>No recent staff requests recorded.</p>:
            staff.staff.map((person,index)=><article key={index}><b>{person.name} · {person.role}</b>
              <small>{person.assigned.join(' · ')} · {dateTime(person.seen)} SAST</small></article>)}
        </details></section>
        <section><details open={showHistory}>
          <summary><strong>Bookings &amp; Payments</strong></summary>
          <p>Outstanding bookings · {recorded(payment.outstandingBookings)} ({recorded(payment.imported)} from the snapshot)</p>
          <p>Active payment windows · {recorded(payment.activeWindows)}</p>
          <p>Active balance links · {recorded(payment.activeLinks)}</p>
          <p>Approved, awaiting fulfilment · {recorded(payment.awaitingFulfilment)}</p>
          <p>Overdue holds without a decision · {recorded(payment.overdue)}</p>
          <p>Recorded expiries, all time · {recorded(payment.expiredHolds)}</p>
          <p>PayFast activity, provider confirmations and ITNs are unverified.</p>
          <article>
            <h3>Checkout history</h3>
            <p>Up to 50 local bookings created in the period. Filters leave the overall counts unchanged.</p>
            <form className={s.actions} method="get" key={period+booking}>
              <label>Period<select className="field" name="period" defaultValue={period}>
                {Object.entries(periods).map(([value,label])=><option value={value} key={value}>{label}</option>)}
              </select></label>
              <label>Booking reference<input className="field" name="booking" type="search" size={12} maxLength={80} defaultValue={booking}/></label>
              <button className="secondary">Apply</button>
            </form>
            {!milestones.length&&<p>No matching local checkouts.</p>}
          </article>
          {milestones.map(item=><article key={item.reference}>
            <Link className="secondary" prefetch={false} href={'/bookings?'+new URLSearchParams({q:item.reference,selected:item.reference})}>{item.reference}</Link>
            <p>{item.venue} · {dateTime(item.created)} SAST</p>
            <p>Booking payment · {item.payment.replaceAll('_',' ')}</p>
            {item.expires&&<p>Hold deadline · {dateTime(item.expires)} SAST</p>}
            <p>Local decision · {item.decision??'Not recorded'}</p>
            <p>Positive receipts · {item.receipts} · Issued tickets marked valid · {recorded(item.issued)}</p>
            <p>Confirmation in local inbox · {item.confirmation??'Not verified'}</p>
          </article>)}
        </details></section>
      </div>
      <div>
        <section><details id="operations-health">
          <summary><strong>System Health &amp; Performance</strong></summary>
          <p>Overview read · {overview.elapsedMs} ms · Local foreign keys {health.foreignKeys?'enabled':'disabled'}</p>
          <p>Last report · {health.lastReport??'Not recorded'}</p>
          <p>Recorded events · {periods[period]} · {health.checkoutFailures} failed checkouts · {health.reportFailures} failed reports · {health.busyReports} blocked reports · {health.rateLimits} rate limits</p>
          <p>Hosted availability and provider response times are not measured here.</p>
          <article><h3>Local backlog</h3>
            {queue.messages?<><p>Outbox · {queue.messages.pending} pending · {queue.messages.failed} failed</p>
              <p>Local inbox · {queue.messages.delivered} delivered · {queue.messages.suppressed} suppressed</p></>:
              <p>No local delivery evidence available.</p>}
            <p>Open staff issues · {recorded(queue.issues)}</p>
            <p>New maintenance enquiries · {recorded(queue.newEnquiries)}</p>
            <p>Manual refund cases · {recorded(queue.refundCases)} · Settlement unverified</p>
          </article>
        </details></section>
        <section><details>
          <summary><strong>Maintenance Controls</strong></summary>
          {!maintenance?<p>Maintenance status unavailable.</p>:!maintenance.revision?<p>No saved maintenance changes.</p>:
            <p>Public pause · {maintenance.public?maintenance.scope:'Off'} · Staff pause · {maintenance.staff?'On':'Off'}</p>}
          <p>Use Maintenance Controls above to manage pauses and enquiries.</p>
        </details></section>
        <section><details>
          <summary><strong>Advanced Tools</strong></summary>
          <p>Review local evidence</p>
          <div className={s.actions}>
            <Link className="secondary" prefetch={false} href="/reports/financial">Box Office financials</Link>
            <Link className="secondary" prefetch={false} href="/reports/tickets">Ticket Sales</Link>
            <Link className="secondary" prefetch={false} href="/payments/reconciliation">Payment reconciliation</Link>
            <Link className="secondary" prefetch={false} href="/issues">Staff issues</Link>
          </div>
        </details></section>
      </div>
    </div>
  </>;
}

export default async function Operations({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  if(user.role!=='owner'||user.id!=='owner')redirect('/');
  const params=await searchParams;
  let overview:Overview;
  try{overview=operationsOverview(user,params)}
  catch(error){
    if(!(error instanceof RequestError))throw error;
    return <div className={s.wrap}><h1>Platform Operations</h1><p role="alert">{error.message}</p>
      <Link className="secondary" href="/operations" prefetch={false}>Reset filters</Link></div>;
  }
  const store=db();
  const snapshot=store.prepare('SELECT acquired FROM environment').get()!;
  const activity=store.prepare('SELECT actor,action,created FROM events ORDER BY id DESC LIMIT 20').all();
  const feedback=store.prepare('SELECT area,actor,message,created FROM feedback ORDER BY rowid DESC LIMIT 30').all();
  const messages=store.prepare('SELECT topic,count(*) n FROM outbox GROUP BY topic ORDER BY topic').all();
  return <div className={s.wrap}>
    <p className="eyebrow">Private access · Owner</p><h1>Platform Operations</h1>
    <div className={s.actions}>
      <form method="get">
        <input type="hidden" name="period" value={overview.period}/>
        <input type="hidden" name="booking" value={overview.booking}/>
        <button className="secondary">Refresh Now</button>
      </form>
      <Link className="secondary" href="/settings">Settings</Link><Link className="secondary" href="/communications">Communications</Link><Link className="secondary" href="/communications?mine=1">My messages</Link>
      <Link className="secondary" href="/operations/maintenance">Maintenance Controls</Link>
      <Link className="secondary" href="/audit">Audit Trail</Link>
      <Link className="secondary" href="/payments/reviews">Cancellation reviews</Link>
      <Link className="secondary" href="/settings#scam-access">Scam Reports access</Link>
      {canPreview(user)&&<a className="secondary" href="/scam-reports">Scam Reports</a>}</div>
    <article className={s.status}>
      <div><h2>Zingara 2.0</h2><p>{process.env.Z2_QA==='1'?'Quality assurance':'Local development'} · Independent database</p></div>
      <div><h3>Data snapshot</h3><p>{dateTime(snapshot.acquired)}</p></div>
      <div><h3>Simulated services</h3><p>No live payments or delivery</p></div>
    </article>
    <Evidence overview={overview} showHistory={params.period!==undefined||!!overview.booking}/>
    <div className={s.columns}>
      <div>
        <section><h2>Management feedback</h2>{!feedback.length&&<p>No feedback yet</p>}
          {feedback.map((row,i)=><article key={i}><b>{String(row.area)}</b><p>{String(row.message)}</p>
            <small>{String(row.actor)} · {dateTime(row.created)}</small></article>)}</section>
        <section><h2>Local communications</h2>
          {messages.length?messages.map(row=><p key={String(row.topic)}>{String(row.topic).replaceAll('-',' ')} · {String(row.n)}</p>):<p>No messages recorded</p>}</section>
      </div>
      <section><h2>Recent activity</h2>
        {activity.map((r,i)=><article key={i}><b>{String(r.action).replace(/[.\-_]/g,' ')}</b>
        <small>{String(r.actor)} · {dateTime(r.created)}</small></article>)}
      </section>
    </div>
  </div>
}
