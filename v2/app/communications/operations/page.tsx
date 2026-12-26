import {activityDesk} from '../../../lib/communications-activity';
import {ActivityCentre} from './activity';
import {heldDietary} from '../../../lib/communications-dietary';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {venues} from '../../../lib/common';
import {operationalAccess,operationalDesk} from '../../../lib/communications-operational';
import {NoticeEditor} from '../staff/routes';
import {ScheduleEditor} from './settings';
import s from '../../desk.module.css';

export default async function Operations({searchParams}:{searchParams:Promise<{dietary?:string}>}){
  const user=await requireActor();
  if(!operationalAccess(user))redirect('/');
  const {configurations,routes,history:messages}=operationalDesk(user);
  const notifications=activityDesk(user);
  const history=messages.filter(item=>!['floor-assignment-paused','attendance-declined'].includes(item.topic));
  const {dietary}=await searchParams;
  const held=user.role==='owner'&&user.id==='owner'?heldDietary(user,dietary):[];
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Private staff inbox</p><h1>Operational notices</h1></div>
      {canStaff(user,'communications:manage')&&<Link className="secondary" href="/communications">Communications</Link>}
    </div>
    {notifications&&<ActivityCentre value={notifications}/>}
    <section className={s.list}>
      <div className={s.row}><h2>My latest notices</h2></div>
      {!history.length&&<p className={s.row}>No personal notices.</p>}
      {history.map(item=><details className={s.row} key={item.venue+item.event+item.topic}>
        <summary>{item.subject}
          <small>{venues[item.venue]} · {item.copy.toUpperCase()} · {new Date(item.processed).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})} SAST</small>
        </summary>
        <div className={s.copy}>{item.detail.split('\n').map((line,index)=>
          <div key={index}>{line===item.link||line==='Open booking: '+item.link?null:line||<br/>}</div>)}</div>
        {item.link&&<Link className={s.link} href={item.link} prefetch={false}>
          {item.topic==='invoice-request-reminders'?'View invoice requests':item.topic==='floor-assignment-paused'?'Floor Studio':'Open booking'}
        </Link>}
      </details>)}
    </section>
    {!!held.length&&<section className={s.list} id="dietary">
      <div className={s.row}><h2>Dietary orders</h2><small>Held · Designated staff profile unavailable</small></div>
      {held.map(order=><div key={order.event} className={s.row}>
        <div><b>{order.subject}</b><small>{venues[order.venue]} · {new Date(order.processed).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})} SAST</small>
          {order.event===dietary&&<div className={s.copy}>{order.body?.message??'Preview unavailable. The confirmed order changed.'}</div>}
        </div>
        <Link className={s.link} prefetch={false} href={order.event===dietary?'/communications/operations#dietary':
          '/communications/operations?dietary='+encodeURIComponent(order.event)+'#dietary'}>{order.event===dietary?'Close':'Preview'}</Link>
      </div>)}
    </section>}
    {routes.length>0&&<NoticeEditor routes={routes} subscriptions={[]}/>}
    {configurations.length>0&&<>
      <h2>Schedules</h2>
      <div className={s.grid}>
        {configurations.map(item=><ScheduleEditor key={item.venue} item={item}/>)}
      </div>
    </>}
  </div>
}
