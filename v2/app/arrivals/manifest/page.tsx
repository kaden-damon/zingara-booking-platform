import {redirect} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {dailyManifest} from '../../../lib/manifest';
import {RequestError} from '../../../lib/access';
import {canManifest} from '../../../lib/manifest-scope';
import {staffShow} from '../../../lib/staff';
import {Sheet} from './sheet';

export const metadata={title:'Manifests · Zingara'};
export default async function ManifestPage({searchParams}:{searchParams:Promise<{show?:string|string[];kind?:string|string[]}>}){
  const staff=await requireActor();
  const {show,kind='daily'}=await searchParams;
  if((kind!=='daily'&&kind!=='floor')||!canManifest(staff,kind))redirect('/');
  if(typeof show!=='string'||!/^[1-9]\d*$/.test(show))redirect('/arrivals');
  if(!Number.isSafeInteger(Number(show))||!staffShow(staff,'tickets:validate',Number(show)))redirect('/arrivals');
  let result;
  try{result=dailyManifest(staff,Number(show),kind);}
  catch(error){
    if(!(error instanceof RequestError)||error.status!==409)throw error;
    return <section className="page-state"><h1>Manifest unavailable</h1><p role="alert">Ask Box Office to review the saved agreement and table assignments.</p>
      <a className="secondary" href={'/arrivals?show='+show}>Back to arrivals</a></section>;
  }
  if(!result)redirect('/arrivals');
  return <Sheet key={kind+result.show.id} data={result} kind={kind} daily={canManifest(staff,'daily',result.show.venue)}/>;
}
