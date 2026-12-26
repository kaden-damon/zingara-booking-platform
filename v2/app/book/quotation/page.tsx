import {redirect} from 'next/navigation';
import Link from 'next/link';
import {guestQuotes} from '../../../lib/quotes';
import {AuthError,requestAccess} from '../../../lib/auth';
import {RequestError} from '../../../lib/access';
import {Quotation} from '../../quotes/quotation';
import s from '../../desk.module.css';
import book from '../book.module.css';
import {ArrowLeft} from 'lucide-react';

export default async function GuestQuotation({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next='+encodeURIComponent('/book?mine=1'));
  const params=await searchParams;
  const ref=typeof params.ref==='string'?params.ref:'';
  let quotes:ReturnType<typeof guestQuotes>=[];
  try{if(ref)quotes=guestQuotes(access,ref)}
  catch(error){if(!(error instanceof RequestError||error instanceof AuthError))throw error}
  const quote=quotes.find(q=>q.ref===ref&&String(q.version)===params.version);
  return <div className={s.wrap+' '+book.quotation}>
    <div className={s.actions}><Link href="/book?mine=1" prefetch={false} className={book.back}><ArrowLeft size={16} aria-hidden/>My bookings</Link></div>
    {quote?<Quotation quote={quote} guest/>:<div className={s.card}><h1>Quotation unavailable</h1>
      <p>This quotation link has expired or was replaced.</p></div>}
  </div>;
}
