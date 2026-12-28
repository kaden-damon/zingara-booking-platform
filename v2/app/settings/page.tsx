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
  const staff=owner?staffList(user):[];
  const privacy=cookiePrivacy();
  const {users,alerts}=securityActivity(user);
  return <div className={s.wrap}>
    <div className={c.sections}>
        <section>
          <h1 tabIndex={-1} id="windows">Booking windows</h1>
          <div className={c.modules}>{(['cape-town','johannesburg'] as const).map(venue=>
            <VenueForm key={venue} initial={venueSales(user,venue)}/>)}</div>
        </section>
        {owner&&<section>
          <h1 tabIndex={-1} id="family-rate">Friends &amp; Family</h1>
          <p className={s.sub}>Staff-only rates apply to future manual bookings. Existing prices stay unchanged.</p>
          <div className={c.modules}>{(['cape-town','johannesburg'] as const).map(venue=>
            <FamilyRateForm key={venue} initial={familyRate(user,venue)}/>)}</div>
        </section>}
        <section>
          <h1 tabIndex={-1} id="experience">Guest experience</h1>
          <div className={c.modules}>{owner&&(['cape-town','johannesburg'] as const).map(venue=>{
            const desk=phraseDesk(user,venue);
            return <Phrases key={venue} desk={desk}/>;
          })}
          <PrivacyForm {...privacy}/></div>
        </section>
        <section>
          <h1 tabIndex={-1} id="sessions">Access and sessions</h1>
          <div className={s.list}>{users.map(u=><div className={s.row} key={String(u.id)}><div>
            <b>{String(u.id)} · {u.role==='owner'?'Owner':'Reviewer'}</b>
            <small>{!u.enabled?'Disabled':u.paired?'Authenticator paired':'Enrolment pending'} · {String(u.sessions)} active {u.sessions===1?'session':'sessions'}</small>
          </div>{u.id===user.id?<Link className={s.link} href="/security">Manage my devices</Link>:Number(u.sessions)>0&&<EndSessions target={String(u.id)}/>}</div>)}</div>
        </section>
        {owner&&<section>
          <h1 tabIndex={-1} id="scam-access">Scam Reports access</h1>
          <div className={s.bar}>
            {canPreview(user)&&<a className={s.link} href="/scam-reports">Scam Reports</a>}</div>
          <p className={s.sub}>Preview Access covers fictional reports and booking verification. Genuine cases, public intake and external alerts remain off.</p>
          <div className={s.list}>{previewGrants(user).map(u=><PreviewGrant key={u.id+'-'+u.version+'-'+u.revision} initial={{...u}}/>)}</div>
          <details><summary>Notifications and retention</summary>
            <p className={s.sub}>Proposed alert to Tracy and Fatima, with Kaden in copy. Approval is pending. Delivery is disabled.</p>
            <p className={s.sub}>{scamRetentionProposal}</p>
          </details>
          <VerificationCleanup/>
        </section>}
        {owner&&<section>
          <h1 tabIndex={-1} id="staff">Staff assignments</h1>
          <p className={s.sub}>Assign a role and venues to a paired account. Changes end active sessions.</p>
          <div className={s.list}>{staff.map(person=><StaffForm key={person.id+'-'+person.version+'-'+person.revision} initial={person}/>)}
          {!staff.length&&<p className={s.row}>No accounts available for assignment.</p>}</div>
          <details><summary>Platform terms register</summary>
          {termsRegister(user).map((item,i)=><p key={i}>{item.actor} · {item.version} · {item.accepted} UTC</p>)}</details>
        </section>}
        <section>
          <h1 tabIndex={-1} id="activity">Security activity</h1>
          <div className={s.bar}>{!!auditVenues(user).length&&<Link href="/audit?category=security-alerts" className={s.link}>View security alerts</Link>}</div>
          <div className={s.list}>{alerts.length===0&&<p className={s.row}>No security alerts.</p>}
          {alerts.map(a=><div key={Number(a.id)} className={s.row}><b>{a.label}</b>
            <small>{String(a.actor)} · {String(a.created)} UTC</small></div>)}</div>
        </section>
    </div>
  </div>
}
