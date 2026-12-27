import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {managesSecret,secretSettings} from '../../../lib/enquiry-secret';
import {Switches} from './switches';
import s from '../../desk.module.css';

export default async function SecretSettings(){
  const user=await requireActor();
  if(!managesSecret(user))redirect('/');
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Public booking</p><h1>The Secret Guest List</h1></div>
      {user.role==='owner'&&<Link href="/settings" className="secondary">Settings</Link>}
    </div>
    <Switches initial={secretSettings(user)}/>
  </div>
}
