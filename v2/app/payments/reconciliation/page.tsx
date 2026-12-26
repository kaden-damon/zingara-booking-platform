import {FinanceNav} from '../navigation';
import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {requestAccess} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {RequestError} from '../../../lib/access';
import {reconciliationDesk} from '../../../lib/reconciliation';
import {History} from './History';

export default async function Reconciliation({searchParams}:{searchParams:Promise<{venue?:string;id?:string}>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next=/payments/reconciliation');
  if(!canStaff(access.user,'bookings:reconcile'))redirect('/');
  try{access.checkFresh()}catch{
    return <div className="page-state"><h1>Payment reconciliation</h1><p>Confirm your identity to continue.</p><Link className="primary" href="/login?reauth=1&next=/payments/reconciliation">
      Sign in again to review payments</Link></div>;
  }
  let data;
  try{data=reconciliationDesk(access,await searchParams)}
  catch(error){
    if(error instanceof RequestError||error instanceof Error&&'status' in error&&error.status===403)notFound();
    throw error;
  }
  return <History key={data.venue+'-'+data.selected?.id} data={data}><FinanceNav user={access.user}/></History>;
}
