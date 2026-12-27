import {redirect,notFound} from 'next/navigation';
import {requestAccess,signInPath} from '../../lib/auth';
import {canStaff} from '../../lib/staff';
import {RequestError} from '../../lib/access';
import {compDesk} from '../../lib/comp-desk';
import {Desk} from './Desk';

export default async function Complimentary({searchParams}:{searchParams:Promise<{show?:string}>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!canStaff(access.user,'bookings:manage'))redirect('/');
  const {show}=await searchParams;
  if(show!==undefined&&(typeof show!=='string'||!/^[1-9]\d*$/.test(show)||!Number.isSafeInteger(Number(show))))notFound();
  let fresh=true;
  try{access.checkFresh()}catch{fresh=false}
  let data;
  try{data=compDesk(access.user,show?Number(show):undefined)}
  catch(error){
    if(error instanceof RequestError&&error.status===409)return <p role="alert">{error.message}</p>;
    if(error instanceof RequestError||error instanceof Error&&'status' in error&&error.status===403)notFound();
    throw error;
  }
  return <Desk key={data.selected?.id} data={data} fresh={fresh}/>;
}
