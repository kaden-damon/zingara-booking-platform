import {Star} from 'lucide-react';
import {Pagination} from '../../../pagination';
import c from '../../mail.module.css';
import Link from 'next/link';
import {requireActor} from '../../../../lib/auth';
import {installReviews} from '../../../../lib/communications-reviews';
import {publishedReviews} from '../../../../lib/communications-report';
import {showDate,venues,type Venue} from '../../../../lib/common';
import {RequestError} from '../../../../lib/access';
import s from '../../../desk.module.css';

export default async function Published({searchParams}:{searchParams:Promise<Record<string,string>>}){
  await requireActor();
  installReviews();
  const query=new URLSearchParams(await searchParams);
  const path='/communications/reviews/published';
  let data;
  try{data=publishedReviews(query)}
  catch(error){
    if(error instanceof RequestError)return <div className={s.wrap}><p>{error.message}</p><Link href={path}>Clear filters</Link></div>;
    throw error;
  }
  const {reviews,pagination}=data;
  function link(page:number){const next=new URLSearchParams(query);next.set('page',String(page));return path+'?'+next}
  return <div className={s.wrap}>
    <div className={s.top}><h1>Published reviews</h1></div>
    <form className={c.reviewFilters} action={path}>
      <select name="venue" aria-label="Venue" className="field" defaultValue={query.get('venue')??''}>
        <option value="">All venues</option>{Object.entries(venues).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <label><input type="checkbox" name="featured" value="true" defaultChecked={query.has('featured')}/> Featured only</label>
      <button className="secondary">Filter</button>
    </form>
    {!reviews.length&&<div className={s.list}><p className={c.empty}><Star size={20} aria-hidden/>No published reviews found.</p></div>}
    <div className={c.reviewFeed}>
    {reviews.map(row=><article className={s.card} key={row.publicReviewId}>
      <div className={c.byline}><h2>{row.displayName}</h2>
        <span className={c.score} aria-label={row.rating+' out of 5 stars'}>{row.rating} / 5 <Star fill="currentColor" size={14} aria-hidden/></span>
      </div>
      <p className={s.sub}>{venues[row.venue as Venue]} · {showDate(row.performanceDate)} · {row.verifiedGuest?'Verified guest':'Invited guest'}</p>
      <p className={s.copy}>{row.reviewText}</p>
    </article>)}
    </div>
    <Pagination label="Published reviews" page={pagination.page} pages={pagination.totalPages} total={pagination.totalReviews} href={link}/>
  </div>
}
