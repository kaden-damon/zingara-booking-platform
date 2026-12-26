import {redirect} from 'next/navigation';
import Link from 'next/link';
import {requireActor} from '../../../lib/auth';
import {promotionsDesk} from '../../../lib/promotions-settings';
import {PromotionLibrary} from './library';
import s from '../../desk.module.css';

export default async function Promotions(){
  const user=await requireActor();
  if(user.role!=='owner'||user.id!=='owner')redirect('/');
  const data=promotionsDesk(user);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Settings</p><h1>Promo codes</h1></div>
      <Link className="secondary" href="/settings">Settings</Link></div>
    <PromotionLibrary data={data}/>
  </div>;
}
