import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {previewGrants,canPreview} from '../../lib/scam-access';
import {scamRetentionProposal} from '@/lib/scamReports';
import {PreviewGrant,VerificationCleanup} from './preview';
import {securityActivity,venueSales} from '../../lib/settings';
import {VenueForm,EndSessions} from './settings';
import s from '../desk.module.css';

const messages:Record<string,string>={'auth.rate-limit':'Sign-in attempts limited','auth.reset':'Account reset',
  'auth.disabled':'Account disabled','auth.recovery-started':'Authenticator recovery started',
  'auth.sessions-ended':'Sessions ended','auth.other-sessions-revoked':'Other sessions ended'};
export default async function Settings(){
  const user=await requireActor();
  if(user.role!=='owner')redirect('/');
  const {users,alerts}=securityActivity(user);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Platform Operations</p><h1>Settings</h1></div>
      <div className={s.actions}><Link href="/communications" className="secondary">Notifications</Link>
      <Link href="/security" className="secondary">My security</Link></div></div>
    <h2>Public booking windows</h2>
    <div className={s.grid}>{(['cape-town','johannesburg'] as const).map(venue=>
      <VenueForm key={venue} initial={venueSales(user,venue)}/>)}</div>
    <h2>Access and sessions</h2>
    <div className={s.list}>{users.map(u=><div className={s.row} key={String(u.id)}><div>
      <b>{String(u.id)} · {u.role==='owner'?'Owner':'Reviewer'}</b>
      <small>{!u.enabled?'Disabled':u.paired?'Authenticator paired':'Enrolment pending'} · {String(u.sessions)} active {u.sessions===1?'session':'sessions'}</small>
    </div>{u.id===user.id?<Link className={s.link} href="/security">Manage my devices</Link>:Number(u.sessions)>0&&<EndSessions target={String(u.id)}/>}</div>)}</div>
    {user.id==='owner'&&<section className={s.card} id="scam-access">
      <div className={s.top}><h2>Scam Reports · Access Management</h2>
        {canPreview(user)&&<a className={s.link} href="/scam-reports">Scam Reports</a>}</div>
      <p className={s.sub}>Preview Access covers fictional reports and booking verification. Genuine cases, public intake and external alerts remain off.</p>
      <div className={s.list}>{previewGrants(user).map(u=><PreviewGrant key={u.id+'-'+u.version+'-'+u.revision} initial={{...u}}/>)}</div>
      <details><summary>Notifications and retention</summary>
        <p className={s.sub}>Proposed alert to Tracy and Fatima, with Kaden in copy. Approval is pending. Delivery is disabled.</p>
        <p className={s.sub}>{scamRetentionProposal}</p>
      </details>
      <VerificationCleanup/>
    </section>}
    <h2>Security activity</h2>
    <div className={s.list}>{alerts.length===0&&<p className={s.row}>No security alerts.</p>}
    {alerts.map(a=><div key={Number(a.id)} className={s.row}><b>{messages[String(a.action)]}</b>
      <small>{String(a.actor)} · {String(a.created)} UTC</small></div>)}</div>
  </div>
}
