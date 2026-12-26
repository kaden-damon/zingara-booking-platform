import {OperationsNav} from '../navigation';
import {redirect} from 'next/navigation';
import {requestAccess} from '../../../lib/auth';
import {maintenanceDesk} from '../../../lib/maintenance';
import Controls from './Controls';
import s from '../../desk.module.css';

export default async function Maintenance({searchParams}:{searchParams:Promise<{page?:string}>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next=/operations/maintenance');
  if(access.user.role!=='owner'||access.user.id!=='owner')redirect('/');
  const {page}=await searchParams;
  const data=maintenanceDesk(access,typeof page==='string'&&/^[1-9]\d{0,5}$/.test(page)?Number(page):1);
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Platform Operations</p><h1>Maintenance Controls</h1></div>
    </div>
    <OperationsNav user={access.user}/>
    <Controls key={[data.page,data.revision].join('-')} initial={data}/>
  </div>;
}
