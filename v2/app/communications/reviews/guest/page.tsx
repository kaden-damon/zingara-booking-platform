import {Star,ChevronRight} from 'lucide-react';
import c from '../../mail.module.css';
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
  return <div className={s.wrap+' '+c.reviewForm}>
    <div className={s.top}><h1>{item?'Share your experience':'My reviews'}</h1>
      {invitation&&<Link href="/communications/reviews/guest" className="secondary">My reviews</Link>}
    </div>
    {item?<article className={s.card}>
      <div><p className="eyebrow">{item.verified?'Verified guest invitation':'Invited guest invitation'}</p>
        <h2>{settings().showTitle}</h2>
        <p>{venues[item.venue]} · {showDate(item.date)} · {item.time}</p>
      </div>
      {item.state==='submitted'?<div role="status"><h2>Thank you. Your review has been received.</h2>
        <p>Your review is now with the Zingara team.</p></div>:item.state==='ready'?<Submission key={item.id} id={item.id}/>:
        <p>This invitation is no longer available.</p>}
    </article>:<>
      <div className={s.list}>
        {!list.length&&<p className={c.empty}><Star size={20} aria-hidden/>{invitation?'Review invitation unavailable.':'No review invitations.'}</p>}
        {list.map(row=><Link key={row.id} className={s.row} href={'/communications/reviews/guest?invitation='+row.id}>
          <div><b>{row.ref}</b><small>{venues[row.venue]} · {showDate(row.date)}</small></div>
          <span className={s.actions}>{row.state==='ready'?'Share your experience':row.state==='submitted'?'Submitted':row.state==='expired'?'Expired':'Unavailable'}<ChevronRight size={15} aria-hidden/></span>
        </Link>)}
      </div>
      <Preference {...reviewPreference(user.id)}/>
    </>}
  </div>
}
