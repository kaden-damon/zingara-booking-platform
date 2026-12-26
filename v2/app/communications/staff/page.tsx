import {CommunicationsNav} from '../navigation';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {venues} from '../../../lib/common';
import {noticeScope,staffNotices} from '../../../lib/communications-staff';
import {NoticeEditor} from './routes';
import s from '../../desk.module.css';

export default async function Staff(){
  const user=await requireActor();
  if(!noticeScope(user).length)redirect('/');
  const {history,routes,subscriptions}=staffNotices(user);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Staff emails</p><h1>Enquiry notifications</h1></div>
    </div>
    <CommunicationsNav user={user}/>
    <NoticeEditor routes={routes} subscriptions={subscriptions}/>
    <section className={s.list}>
      <div className={s.row}><h2>My latest notifications</h2></div>
      {!history.length&&<p className={s.row}>No personal notices.</p>}
      {history.map(item=><div key={item.event+item.topic+item.venue} className={s.row}>
        <div><b>{item.subject}</b>
          <small>{item.copy.toUpperCase()} · {venues[item.venue]} · {new Date(item.at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})} SAST</small>
          {item.replyTo&&<small>Reply-To · {item.replyTo}</small>}
        </div>
        {item.topic==='corporate-staff'?<Link className="secondary" href={'/enquiries?kind=corporate&venue='+item.venue+'&q='+encodeURIComponent(item.event)}>
          Open Corporate enquiry
        </Link>:<Link className="secondary" href={item.topic==='daily-waitlist'?'/enquiries?kind=waitlist&venue='+item.venue:'/enquiries?q='+encodeURIComponent(item.event)}>
          {item.topic==='daily-waitlist'?'Open Waitlist':'Open Waitlist entry'}
        </Link>}
      </div>)}
    </section>
  </div>
}
