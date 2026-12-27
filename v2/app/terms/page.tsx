import {redirect} from 'next/navigation';
import {rawAccess} from '../../lib/auth';
import {requiresTerms} from '../../lib/staff';
import {LegalCentre} from '../book/policies';
import {Terms} from './terms';

export default async function Review({searchParams}:{searchParams:Promise<{full?:string}>}){
  const access=await rawAccess();
  if(!access)redirect('/login');
  if((await searchParams).full==='1')return <LegalCentre slug="terms-and-conditions" terms={requiresTerms(access.user)}/>;
  if(!requiresTerms(access.user))redirect('/');
  return <Terms/>;
}
