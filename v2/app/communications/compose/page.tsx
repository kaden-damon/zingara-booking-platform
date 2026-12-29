import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {composeOptions} from '../../../lib/communications-compose';
import {Composer} from './composer';
import {ShowTemplates} from './manual';
import s from '../../desk.module.css';

export default async function Compose(){
  const actor=await requireActor();
  if(!canStaff(actor,'communications:manage'))redirect('/');
  const {templates,edits,variables,...options}=composeOptions(actor);
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Communications</p><h1>Guest messages</h1></div>
      <ShowTemplates templates={templates} edits={edits} variables={variables} shows={options.shows} venues={options.venues}/>
    </div>
    <Composer {...options}/>
  </div>
}
