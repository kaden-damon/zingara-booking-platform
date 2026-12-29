import { redirect } from 'next/navigation';
import { rawAccess } from '../../lib/auth';
import {returnTo} from '../../lib/destination';
import { guestSupport } from '../../lib/guest-support';
import { SignIn } from './sign-in';

export const metadata = { title:'Sign in · Zingara', robots:{index:false,follow:false} };

export default async function LoginPage({searchParams}:{searchParams:Promise<{reauth?:string,next?:string}>}) {
  const params=await searchParams;
  if (await rawAccess() && params.reauth!=='1') redirect('/');
  return <SignIn support={guestSupport()} next={returnTo(params.next)} />;
}
