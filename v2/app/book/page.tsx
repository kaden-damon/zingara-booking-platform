import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { requireActor } from '../../lib/auth';
import { venues, showDate } from '../../lib/common';
import { guestInfo, guestJourneyScope, ownOrder, ownOrders, GuestError } from '../../lib/guest';
import { royalDecrees } from '@/lib/royalDecrees';
import { Journey, Confirmation } from './journey';
import s from './book.module.css';

export const metadata = { title: 'Book your evening · Zingara' };

export default async function Book({searchParams}: {searchParams: Promise<Record<string,string | string[] | undefined>>}) {
  const user = await requireActor();
  const query = await searchParams;
  if (query.policy) {
    const policy = royalDecrees.find(item => item.slug === query.policy);
    return <article className={s.document}>
      <Link className={s.back} href={policy ? '/book?policy=all' : '/book'}><ArrowLeft size={16}/>{policy ? 'Legal Centre' : 'Book your evening'}</Link>
      <h1>{policy?.title ?? 'Legal Centre'}</h1>
      {policy ? policy.sections.map((section,i) => <section key={i}>
        <h2>{section.heading}</h2>
        {section.body.map((p,j) => <p key={j}>{p}</p>)}
        {section.items && <ul>{section.items.map((p,j) => <li key={j}>{p}</li>)}</ul>}
      </section>) : royalDecrees.map(item => <Link className={s.choice} key={item.slug} href={'/book?policy='+item.slug}>{item.title}<ChevronRight size={16}/></Link>)}
    </article>;
  }
  if (query.mine || query.ref) {
    if (typeof query.ref === 'string') {
      let order;
      try {
        order = ownOrder(user.id,query.ref.toUpperCase());
      } catch (error) {
        if (!(error instanceof GuestError)) throw error;
      }
      if(order) return <Confirmation initial={order}/>;
    }
    const orders = ownOrders(user.id);
    return <article className={s.document}>
      <Link className={s.back} href="/book"><ArrowLeft size={16}/> Book your evening</Link>
      <h1>My bookings</h1>
      <form className={s.search} action="/book">
        <input className="field" name="ref" aria-label="Booking reference" placeholder="Booking reference" required/>
        <button className="primary">Find booking</button>
      </form>
      {query.ref && <p role="alert">No matching booking found.</p>}
      {!orders.length && !query.ref && <p>No bookings yet.</p>}
      {orders.map(({ref,summary}) => <Link className={s.choice} key={ref} prefetch={false} href={'/book?ref='+ref}>
        <span><b>{venues[summary.venue]} · {showDate(summary.date)}</b>
          <small>{ref} · {summary.kind === 'booking' ? summary.section : summary.kind === 'waitlist' ? 'Waitlist' : 'Corporate enquiry'}</small></span>
        <ChevronRight size={16}/>
      </Link>)}
    </article>;
  }
  const scope = guestJourneyScope(user.id);
  return <Journey key={scope} scope={scope} info={guestInfo()} initial={query.venue === 'johannesburg' ? 'johannesburg' : 'cape-town'}/>;
}
