import c from './settings.module.css';
import {Phrases} from './phrases';
import {phraseDesk} from '../../lib/experience-phrase';
import {cookiePrivacy} from '../../lib/privacy';
import {PrivacyForm} from './privacy';
import {StaffForm} from './staff';
import {staffList,termsRegister,auditVenues} from '../../lib/staff';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {previewGrants,canPreview} from '../../lib/scam-access';
import {scamRetentionProposal} from '@/lib/scamReports';
import {PreviewGrant,VerificationCleanup} from './preview';
import {securityActivity,venueSales,familyRate} from '../../lib/settings';
import {VenueForm,EndSessions,FamilyRateForm} from './settings';
import s from '../desk.module.css';

export default async function Settings(){
  const user=await requireActor();
  if(user.role!=='owner')redirect('/');
  const owner=user.id==='owner';
  const privacy=cookiePrivacy();
  const {users,alerts}=securityActivity(user);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Platform Operations</p><h1>Settings</h1></div>
    </div>
    <div className={c.sections}>
        <section tabIndex={-1} id="windows">
          <h2>Public booking windows</h2>
          <div className={s.grid}>{(['cape-town','johannesburg'] as const).map(venue=>
            <VenueForm key={venue} initial={venueSales(user,venue)}/>)}</div>
        </section>
        {owner&&<section tabIndex={-1} id="family-rate">
          <h2>Friends &amp; Family</h2>
          <p className={s.sub}>Optional staff-only rate for future manual bookings. Existing bookings keep their agreed price.</p>
          <div className={s.grid}>{(['cape-town','johannesburg'] as const).map(venue=>
            <FamilyRateForm key={venue} initial={familyRate(user,venue)}/>)}</div>
        </section>}
        <section tabIndex={-1} id="experience">
          <h2>Guest experience</h2>
          {owner&&(['cape-town','johannesburg'] as const).map(venue=>{
            const desk=phraseDesk(user,venue);
            return <Phrases key={venue+'-'+desk.revision} desk={desk}/>;
          })}
          <PrivacyForm key={privacy.revision} {...privacy}/>
        </section>
        <section tabIndex={-1} id="sessions">
          <h2>Access and sessions</h2>
          <div className={s.list}>{users.map(u=><div className={s.row} key={String(u.id)}><div>
            <b>{String(u.id)} · {u.role==='owner'?'Owner':'Reviewer'}</b>
            <small>{!u.enabled?'Disabled':u.paired?'Authenticator paired':'Enrolment pending'} · {String(u.sessions)} active {u.sessions===1?'session':'sessions'}</small>
          </div>{u.id===user.id?<Link className={s.link} href="/security">Manage my devices</Link>:Number(u.sessions)>0&&<EndSessions target={String(u.id)}/>}</div>)}</div>
        </section>
        {owner&&<section tabIndex={-1} className={s.card} id="scam-access">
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
        {owner&&<section tabIndex={-1} className={s.card} id="staff">
          <h2>Staff assignments</h2>
          <p className={s.sub}>Assign a role and venues to a paired account. Changes end active sessions.</p>
          {staffList(user).map(person=><StaffForm key={person.id+'-'+person.version+'-'+person.revision} initial={person}/>)}
          <details><summary>Platform terms register</summary>
          {termsRegister(user).map((item,i)=><p key={i}>{item.actor} · {item.version} · {item.accepted} UTC</p>)}</details>
        </section>}
        <section tabIndex={-1} id="activity">
          <div className={s.top}><h2>Security activity</h2>{!!auditVenues(user).length&&<Link href="/audit?category=security-alerts" className={s.link}>View security alerts</Link>}</div>
          <div className={s.list}>{alerts.length===0&&<p className={s.row}>No security alerts.</p>}
          {alerts.map(a=><div key={Number(a.id)} className={s.row}><b>{a.label}</b>
            <small>{String(a.actor)} · {String(a.created)} UTC</small></div>)}</div>
        </section>
    </div>
  </div>
}
