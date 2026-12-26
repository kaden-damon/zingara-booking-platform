import {CommunicationsNav} from '../navigation';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {showDate,venues} from '../../../lib/common';
import {dailyReviews} from '../../../lib/communications-daily';
import {DailySettings} from './settings';
import s from '../../desk.module.css';

export default async function Daily(){
  const user=await requireActor();
  if(!canStaff(user,'communications:manage')||!canStaff(user,'bookings:manage'))redirect('/');
  const {enabled,time,settings,subscription,history,preview}=dailyReviews(user);
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">{enabled?time+' SAST':'Schedule off'}</p><h1>Daily Booking Review</h1></div>
    </div>
    <CommunicationsNav user={user}/>
    <div className={s.grid}>
      <DailySettings settings={settings} subscription={subscription}/>
      <section className={s.card}>
        <h2>My reviews</h2>
        {!history.length&&<p>No booking reviews filed.</p>}
        {history.map(entry=><details key={entry.day}>
          <summary>{entry.subject} · {showDate(entry.day)}</summary>
          <p>{entry.items.length} bookings · {entry.items.reduce((n,item)=>n+item.guests,0)} guests</p>
          {entry.items.map(item=><div className={s.row} key={item.ref}>
            <div><Link className={s.link} href={'/bookings?selected='+item.ref}>{item.ref} · {item.guest}</Link>
              <small>{showDate(item.date)} · {item.time} · {venues[item.venue]}</small>
              <small>{item.guests} guests · {item.payment} · {item.state} · {item.tables}</small>
              {!!item.attention.length&&<p>Needs attention · {item.attention.join(' · ')}</p>}
            </div>
          </div>)}
        </details>)}
      </section>
    </div>
    {settings&&<details className={s.list}>
      <summary className={s.row}>Preview · {preview.filter(r=>r.enabled).length} subscribed staff</summary>
      <p className={s.row}>Only bookings with verified staff creation records are included.</p>
      {preview.map(item=><div key={item.id} className={s.row}>
        <b>{item.name}</b>
        <span>{item.enabled?'Subscribed':'Paused'} · {item.bookings} bookings · {item.guests} guests · {item.attention} need attention</span>
      </div>)}
    </details>}
  </div>
}
