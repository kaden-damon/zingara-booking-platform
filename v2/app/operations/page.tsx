import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canPreview} from '../../lib/scam-access';
import {db} from '../../lib/db';
import s from './operations.module.css';

function dateTime(value:unknown){
 return new Date(String(value).includes('T')?String(value):String(value)+'Z').toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
}
export default async function Operations(){
  const user=await requireActor();
  if(user.role!=='owner')redirect('/');
  const store=db();
  const snapshot=store.prepare('SELECT acquired FROM environment').get()!;
  const activity=store.prepare('SELECT actor,action,target,created FROM events ORDER BY id DESC LIMIT 20').all();
  const feedback=store.prepare('SELECT area,actor,message,created FROM feedback ORDER BY rowid DESC LIMIT 30').all();
  const messages=store.prepare('SELECT topic,count(*) n FROM outbox GROUP BY topic ORDER BY topic').all();
  return <div className={s.wrap}>
    <p className="eyebrow">Private access · Owner</p><h1>Platform Operations</h1>
    <div className={s.actions}><Link className="secondary" href="/settings">Settings</Link><Link className="secondary" href="/communications">Communications</Link><Link className="secondary" href="/communications?mine=1">My messages</Link>
      {user.id==='owner'&&<Link className="secondary" href="/operations/maintenance">Maintenance Controls</Link>}
      <Link className="secondary" href="/audit">Audit Trail</Link>
      <Link className="secondary" href="/payments/reviews">Cancellation reviews</Link>
      <Link className="secondary" href="/settings#scam-access">Scam Reports access</Link>
      {canPreview(user)&&<a className="secondary" href="/scam-reports">Scam Reports</a>}</div>
    <article className={s.status}>
      <div><h2>Zingara 2.0</h2><p>{process.env.Z2_QA==='1'?'Quality assurance':'Local development'} · Independent database</p></div>
      <div><h3>Data snapshot</h3><p>{dateTime(snapshot.acquired)}</p></div>
      <div><h3>Simulated services</h3><p>No live payments or delivery</p></div>
    </article>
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
