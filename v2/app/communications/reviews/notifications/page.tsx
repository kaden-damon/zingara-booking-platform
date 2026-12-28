import {venueCopy} from '../../../../lib/show-wording';
import {EditorAction} from '../../../settings/editor';
import {History} from 'lucide-react';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../../lib/auth';
import {canStaff} from '../../../../lib/staff';
import {venues} from '../../../../lib/common';
import {reviewNoticeDesk} from '../../../../lib/communications-review-notices';
import {NoticeEditor} from '../../staff/routes';
import s from '../../../desk.module.css';

const stamp=(now:number)=>new Date(now).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});

export default async function ReviewNotifications(){
  const user=await requireActor();
  if(!canStaff(user,'communications:manage'))redirect('/');
  const desk=reviewNoticeDesk(user);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Staff emails</p><h1>Review notifications</h1></div>
      {!!desk.runs.length&&<EditorAction title="Delivery history" icon={<History size={15} aria-hidden/>}>
        {desk.runs.map((run,index)=><div className={s.row} key={index}>
          <div><b>{run.topic==='review-alert'?'New Review Alerts':'Daily Review Summary'}</b>
            <small>{venues[run.venue]} · {stamp(run.processed)} SAST</small></div>
          <span>{run.state==='filed'?'Filed':run.state==='empty'?'Skipped · No eligible reviews':'No active primary recipient'} · {run.total}</span>
        </div>)}
      </EditorAction>}
    </div>
    <NoticeEditor workflows={desk.settings} routes={desk.routes} subscriptions={desk.subscriptions}/>
    <section className={s.list}>
      <div className={s.row}><h2>My review notifications</h2></div>
      {!desk.history.length&&<p className={s.row}>No personal notices.</p>}
      {desk.history.map(item=><article key={item.event+item.venue+item.topic} className={s.row}>
        <div><b>{item.subject}</b>
          <small>{item.copy.toUpperCase()} · {venues[item.venue]} · {stamp(item.at)} SAST</small>
          <p className={s.copy}>{item.detail.split('\n').map(venueCopy).join('\n')}</p>
        </div>
        <Link href={item.link} className="secondary">{item.topic==='review-alert'?'View review':'Open reviews'}</Link>
      </article>)}
    </section>
  </div>;
}
