import { redirect } from 'next/navigation';
import { actor } from '../../lib/auth';
import { SignIn } from './sign-in';

export const metadata = { title:'Sign in · Zingara', robots:{index:false,follow:false} };

export default async function LoginPage({searchParams}:{searchParams:Promise<{reauth?:string,next?:string}>}) {
  const params=await searchParams;
  if (await actor() && params.reauth!=='1') redirect('/');
  return <SignIn next={params.next==='security'?'/security':params.next==='operations'?'/operations':'/'} />;
}
