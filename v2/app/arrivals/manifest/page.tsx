import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {dailyManifest} from '../../../lib/manifest';
import {Sheet} from './sheet';

export const metadata={title:'Daily manifest · Zingara'};
export default async function ManifestPage({searchParams}:{searchParams:Promise<{show?:string|string[]}>}){
  const staff=await requireActor();
  if(staff.role!=='owner')redirect('/');
  const {show}=await searchParams;
  if(typeof show!=='string'||!/^[1-9]\d*$/.test(show))redirect('/arrivals');
  const result=dailyManifest(staff,Number(show));
  if(!result)redirect('/arrivals');
  return <Sheet key={result.show.id} data={result}/>;
}
