import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {money} from '../../../lib/common';
import {cancellations} from '../../../lib/management';
import s from '../../desk.module.css';

export default async function Refunds(){
  const user=await requireActor();
  if(user.role!=='owner')redirect('/');
  const rows=cancellations(user);
  return <div className={s.wrap}>
    <h1>Cancellation reviews</h1>
    <p className={s.sub}>Amounts awaiting Accounts review. No funds have been returned.</p>
    <div className={s.list}>
      {!rows.length&&<p className={s.row}>No cancellations awaiting review.</p>}
      {rows.map(row=><Link key={row.id} href={'/payments?ref='+row.ref} className={s.row} prefetch={false}>
        <div><b>{row.ref}</b><small>{row.created} UTC · {row.version} notes</small></div>
        <strong>{money(Math.round(row.policy.refundableAmount*100))}</strong>
      </Link>)}
    </div>
  </div>;
}
