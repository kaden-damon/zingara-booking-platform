import {SettingsModule} from './module';
import {Surface} from './surface';
import {MonitorSmartphone,ShieldAlert,UserCheck,Bell,History,Users,FileCheck,ScrollText} from 'lucide-react';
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
  const grants=owner?previewGrants(user):[];
  const terms=owner?termsRegister(user):[];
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
          <div className={c.modules}>{users.map(u=>
            <Surface key={String(u.id)} title={String(u.id)} icon={<MonitorSmartphone aria-hidden/>}
              status={<small>{u.role==='owner'?'Owner':'Reviewer'}</small>}
              action={u.id===user.id?<Link className={s.link} href="/security">Manage my devices</Link>:Number(u.sessions)>0&&<EndSessions target={String(u.id)}/>}>
              {!u.enabled?'Disabled':u.paired?'Authenticator paired':'Enrolment pending'} · {String(u.sessions)} active {u.sessions===1?'session':'sessions'}
            </Surface>)}</div>
        </section>
        {owner&&<section>
          <h1 tabIndex={-1} id="scam-access">Scam Reports access</h1>
          <div className={s.bar}>
            {canPreview(user)&&<a className={s.link} href="/scam-reports">Scam Reports</a>}</div>
          <p className={s.sub}>Preview Access covers fictional reports and booking verification. Genuine cases, public intake and external alerts remain off.</p>
          <div className={c.modules}>
          <SettingsModule title="Preview access" symbol={<UserCheck aria-hidden/>} summary={<b>{grants.filter(g=>g.granted).length} of {grants.length} accounts</b>}>
          <div className={s.list}>{grants.map(u=><PreviewGrant key={u.id+'-'+u.version+'-'+u.revision} initial={{...u}}/>)}</div>
          </SettingsModule>
          <SettingsModule title="Notifications and retention" symbol={<Bell aria-hidden/>} enabled={false} summary={<b>Pending approval</b>}>
            <p className={s.sub}>Proposed alert to Tracy and Fatima, with Kaden in copy. Approval is pending. Delivery is disabled.</p>
            <p className={s.sub}>{scamRetentionProposal}</p>
          </SettingsModule>
          <Surface title="Verification sessions" icon={<History aria-hidden/>} action={<VerificationCleanup/>}>Expired for over 24 hours</Surface>
          </div>
        </section>}
        {owner&&<section>
          <h1 tabIndex={-1} id="staff">Staff assignments</h1>
          <p className={s.sub}>Assign a role and venues to a paired account. Changes end active sessions.</p>
          <div className={c.modules}>
          <SettingsModule title="Roles and venues" symbol={<Users aria-hidden/>}
            summary={<><b>{staff.length} paired accounts</b><span>{staff.filter(person=>person.role).length} assigned</span></>}>
          <div className={s.list}>{staff.map(person=><StaffForm key={person.id+'-'+person.version+'-'+person.revision} initial={person}/>)}
          {!staff.length&&<p className={s.row}>No accounts available for assignment.</p>}</div>
          </SettingsModule>
          <SettingsModule title="Platform terms register" symbol={<FileCheck aria-hidden/>}
            summary={<><b>{terms.length} {terms.length===1?'acceptance':'acceptances'}</b><span>Version and date by account</span></>}>
          {!terms.length&&<p>No acceptances recorded.</p>}
          {terms.map((item,i)=><p key={i}>{item.actor} · {item.version} · {item.accepted} UTC</p>)}</SettingsModule></div>
        </section>}
        <section>
          <h1 tabIndex={-1} id="activity">Security activity</h1>
          <div className={c.modules}>
          <SettingsModule title="Recent alerts" symbol={<ShieldAlert aria-hidden/>}
            summary={<><b>{alerts.length} security {alerts.length===1?'alert':'alerts'}</b><span>{alerts[0]?.label??'No recent activity'}</span></>}>
          <div className={s.list}>{alerts.length===0&&<p className={s.row}>No security alerts.</p>}
          {alerts.map(a=><div key={Number(a.id)} className={s.row}><b>{a.label}</b>
            <small>{String(a.actor)} · {String(a.created)} UTC</small></div>)}</div>
          </SettingsModule>
          {!!auditVenues(user).length&&<Surface title="Audit Trail" icon={<ScrollText aria-hidden/>}
            action={<Link href="/audit?category=security-alerts" className={s.link}>View security alerts</Link>}>Filter events by venue, user and date.</Surface>}
          </div>
        </section>
    </div>
  </div>
}
