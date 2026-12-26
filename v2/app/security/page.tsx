import { cookies } from 'next/headers';
import { requireActor } from '../../lib/auth';
import { localAuth, sessionCookie } from '../../lib/auth-local';
import { listPasskeys } from '../../lib/passkeys';
import { SecurityPanel } from './security-panel';
import styles from './security.module.css';

export const metadata={title:'Account security · Zingara'};

export default async function SecurityPage() {
  const actor=await requireActor();
  const session=(await cookies()).get(sessionCookie)?.value??'';
  const keys=listPasskeys(session);
  return <div className={styles.page}>
    <header>
      <div className="eyebrow">{actor.name} · Private access</div>
      <h1>Account security</h1>
    </header>
    <SecurityPanel keys={keys} fresh={localAuth.fresh(session)}/>
  </div>;
}
