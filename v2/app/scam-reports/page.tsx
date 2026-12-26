import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canPreview} from '../../lib/scam-access';
import {Register} from './register';
import s from '../desk.module.css';

export const metadata={title:'Scam Reports · Zingara'};

export default async function ScamReports(){
  const user=await requireActor();
  if(!canPreview(user))redirect('/book');
  const owner=user.role==='owner'&&user.id==='owner';
  return <section className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Simulated reports</p><h1>Scam Reports</h1></div>
      <nav className={s.actions} aria-label="Verification">
        <Link prefetch={false} className={s.link} href="/verification">Verify</Link>
        <Link prefetch={false} className="secondary" href="/report-a-scam">Report a Scam</Link>
        {owner&&
          <Link prefetch={false} className="secondary" href="/settings#scam-access">Settings</Link>}
      </nav>
    </div>
    <Register owner={owner}/>
  </section>;
}
