import Link from 'next/link';
import {requireActor} from '../../../../lib/auth';
import {settings} from '../../../../lib/availability';
import {showDate,venues} from '../../../../lib/common';
import {guestInvitations,installReviews,reviewPreference} from '../../../../lib/communications-reviews';
import {Preference,Submission} from '../actions';
import s from '../../../desk.module.css';

export default async function MyReviews({searchParams}:{searchParams:Promise<{invitation?:string}>}){
  const user=await requireActor();
  const {invitation}=await searchParams;
  installReviews();
  const list=guestInvitations(user,typeof invitation==='string'?invitation:undefined);
  const item=invitation?list[0]:null;
  return <div className={s.wrap}>
    <div className={s.top}><h1>{item?'Share your experience':'My reviews'}</h1>
      <Link href={invitation?'/communications/reviews/guest':'/communications?mine=1'} className="secondary">{invitation?'My reviews':'My messages'}</Link>
    </div>
    {item?<article className={s.card}>
      <p className={s.sub}>Your feedback helps us shape every performance and guest experience.</p>
      <div><p className="eyebrow">{item.verified?'Verified guest invitation':'Invited guest invitation'}</p>
        <h2>{settings().showTitle}</h2>
        <p>{venues[item.venue]} · {showDate(item.date)} · {item.time}</p>
      </div>
      {item.state==='submitted'?<div role="status"><h2>Thank you. Your review has been received.</h2>
        <p>Your review is now with the Zingara team.</p></div>:item.state==='ready'?<Submission key={item.id} id={item.id}/>:
        <p>This invitation is no longer available.</p>}
    </article>:<>
      <Preference {...reviewPreference(user.id)}/>
      <div className={s.list}>
        {!list.length&&<p className={s.row}>{invitation?'Review invitation unavailable.':'No review invitations.'}</p>}
        {list.map(row=><Link key={row.id} className={s.row} href={'/communications/reviews/guest?invitation='+row.id}>
          <div><b>{row.ref}</b><small>{venues[row.venue]} · {showDate(row.date)}</small></div>
          <span className={s.link}>{row.state==='ready'?'Share your experience':row.state}</span>
        </Link>)}
      </div>
    </>}
  </div>
}
