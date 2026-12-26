import {CommunicationsNav} from '../navigation';
import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {composeOptions} from '../../../lib/communications-compose';
import {Composer} from './composer';
import s from '../../desk.module.css';

export default async function Compose(){
  const actor=await requireActor();
  if(!canStaff(actor,'communications:manage'))redirect('/');
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Communications</p><h1>Guest messages</h1></div>
    </div>
    <CommunicationsNav user={actor}/>
    <Composer {...composeOptions(actor)}/>
  </div>
}
