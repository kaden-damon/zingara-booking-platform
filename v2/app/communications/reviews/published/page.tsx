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
    <div className={s.top}><h1>Published reviews</h1><Link href="/communications?mine=1" className={s.link}>My messages</Link></div>
    <form className={s.tools} action={path}>
      <select name="venue" aria-label="Venue" className="field" defaultValue={query.get('venue')??''}>
        <option value="">All venues</option>{Object.entries(venues).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <label><input type="checkbox" name="featured" value="true" defaultChecked={query.has('featured')}/> Featured only</label>
      <button className="secondary">Filter</button>
    </form>
    {!reviews.length&&<p>No published reviews found.</p>}
    {reviews.map(row=><article className={s.card} key={row.publicReviewId}>
      <h2>{row.displayName} · {row.rating} ★</h2>
      <p className={s.sub}>{venues[row.venue as Venue]} · {showDate(row.performanceDate)} · {row.verifiedGuest?'Verified guest':'Invited guest'}</p>
      <p className={s.copy}>{row.reviewText}</p>
    </article>)}
    {pagination.totalPages>1&&<div className={s.actions}>
      {pagination.page>1&&<Link href={link(pagination.page-1)}>Previous</Link>}
      <span>{pagination.page} of {pagination.totalPages}</span>
      {pagination.hasMore&&<Link href={link(pagination.page+1)}>Next</Link>}
    </div>}
  </div>
}
