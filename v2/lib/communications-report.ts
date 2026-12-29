import {
  getPublishedReviewAggregates,getVisiblePublicReviews,parsePublicReviewFilters,publicReviewContractVersion,
  toPublicReviewPayload,type PublicReviewRecord,
} from '@/lib/reviews/reviews';
import {parseReviewAdminFilters} from '@/lib/reviews/reviewAdmin';
import {
  buildMonthlyGuestReviewReport,reviewReportMonth,selectMonthlyReviewRows,type MonthlyReviewInvitation,
} from '@/lib/reviews/monthlyGuestReviewReport';
import {calculateReviewAnalytics,type ReviewAnalyticsShow} from '@/lib/reviews/reviewAnalytics';
import {parseReviewRatingFilters} from '@/lib/reviews/reviewRatingFilters';
import {expectInput,RequestError} from './access';
import {reviewContent,reviewDelaySql,reviewSelect,reviewVenues,type Review} from './communications-reviews';
import type {Actor,Venue} from './common';
import {db} from './db';
import {staffVenues} from './staff';

function marks(values:string[]){return values.map(()=>'?').join(',')}
export function reviewList(user:Actor,query:URLSearchParams){
  const venues=reviewVenues(user);
  const parsed=parseReviewAdminFilters(query);
  expectInput(parsed.value,'Choose valid review filters.');
  const {venue,contact,privacy,rating,reply}=parsed.value;
  // A shared staff link has only a record ID. The scoped lookup must survive a
  // moderation change, pagination and return through sign-in.
  const target=query.size===1?query.get('id'):null;
  const status=query.get('status')||(target?'all':'needs_review');
  expectInput(['needs_review','published','not_published','all'].includes(status),'Choose a review status.');
  expectInput(venue==='all'||venues.includes(venue),'Venue unavailable.',403);
  const where=['i.venue IN ('+marks(venues)+')'];
  const args:(string|number)[]=[...venues];
  if(target){where.push('i.id=?');args.push(target)}
  if(venue!=='all'){where.push('i.venue=?');args.push(venue)}
  if(status!=='all'){where.push('r.status=?');args.push(status)}
  if(rating){where.push("json_extract(r.content,'$.rating')=?");args.push(rating)}
  if(privacy!=='all'){where.push("json_extract(r.content,'$.privacyRequested')=?");args.push(Number(privacy==='private'))}
  if(contact==='contact_requested')where.push("json_extract(r.content,'$.contactRequested')=1 AND r.contacted IS NULL");
  if(contact==='contacted')where.push('r.contacted IS NOT NULL');
  if(contact==='not_contacted')where.push('r.contacted IS NULL');
  if(reply!=='all')where.push((reply==='replied'?'':'NOT ')+'EXISTS(SELECT 1 FROM review_replies p WHERE p.review=i.id)');
  const search=(query.get('q')??'').trim().slice(0,100);
  if(search){
    where.push("instr(lower(i.ref||' '||i.display||' '||json_extract(r.content,'$.reviewText')),lower(?))>0");
    args.push(search);
  }
  const clause=' WHERE '+where.join(' AND ');
  const count=Number(db().prepare('SELECT count(*) n FROM review_invitations i JOIN guest_reviews r ON r.id=i.id'+clause).get(...args)?.n);
  const pages=Math.max(1,Math.ceil(count/20)),page=Math.min(pages,Math.max(1,Math.trunc(Number(query.get('page'))||1)));
  const rows=db().prepare(reviewSelect+clause+' ORDER BY r.submitted DESC,i.id LIMIT 20 OFFSET ?').all(...args,(page-1)*20) as unknown as Review[];
  const item=rows.find(row=>row.id===query.get('id'));
  if(target)expectInput(item,'Review unavailable.',404);
  const replies=item?db().prepare(`SELECT p.signed,p.sent,json_extract(d.body,'$.message') message FROM review_replies p
    JOIN message_deliveries d ON p.delivery=d.outbox_id WHERE p.review=? ORDER BY p.delivery DESC`).all(item.id):[];
  const history=item?db().prepare("SELECT action,created,actor FROM events WHERE target=? AND action LIKE 'review.%' ORDER BY id DESC").all(item.id):[];
  return {count,pages,page,rows,item,replies,history,venues,status};
}

// Session-only local equivalent of the published feed. Never return a booking, recipient or reply here.
export function publishedReviews(query:URLSearchParams){
  const {value}=parsePublicReviewFilters(query);
  expectInput(value,'Choose valid publication filters.');
  const rows=db().prepare(reviewSelect+" WHERE r.status='published'").all() as unknown as Review[];
  const records:PublicReviewRecord[]=rows.map(row=>({
    ...reviewContent(row),id:row.id,publicDisplayName:row.display,publishedAt:new Date(row.published!).toISOString(),
    publicationMode:row.mode,status:row.status,performanceDate:row.date,verifiedGuest:!!row.verified,featured:!!row.featured,venue:row.venue,
  }));
  const result=getVisiblePublicReviews(records,value);
  return {contractVersion:publicReviewContractVersion,aggregates:getPublishedReviewAggregates(records),
    reviews:result.records.map(toPublicReviewPayload).filter(review=>review!==null),
    pagination:{totalPages:Math.ceil(result.total/value.limit),totalReviews:result.total,limit:value.limit,page:value.page,
      hasMore:value.page*value.limit<result.total}};
}

export function monthlyReviews(user:Actor,query:URLSearchParams,now=Date.now()){
  const permitted=staffVenues(user,'analytics:read');
  const venue=query.get('venue')||'all';
  expectInput(venue==='all'||venue==='cape-town'||venue==='johannesburg','Invalid venue.');
  const allowed=permitted.filter(v=>venue==='all'||v===venue);
  expectInput(allowed.length,'Reporting access required for this venue.',403);
  const month=query.get('month')??'',basis=query.get('basis')??'performance';
  expectInput(basis==='performance'||basis==='submission','Choose a date basis.');
  const asOf=query.has('asOf')?Date.parse(query.get('asOf')!):now;
  expectInput(Number.isFinite(asOf)&&asOf<=now,'Invalid report date.');
  let range,filters;
  try{
    range=reviewReportMonth(month);
    filters=parseReviewRatingFilters(query.get('category')??'overall',query.getAll('stars').filter(Boolean).join(','));
  }catch{throw new RequestError('Choose a valid month, category and ratings.')}
  const first=range.from.slice(0,10),last=range.to.slice(0,10);
  const from=basis==='performance'?first:Date.parse(range.from),to=basis==='performance'?last:Date.parse(range.to);
  const scope=' WHERE i.venue IN ('+marks(allowed)+') AND ';
  const dateColumn=basis==='performance'?'i.date':'r.submitted',sentColumn=basis==='performance'?'i.date':'i.issued';
  const source=db().prepare(reviewSelect+scope+dateColumn+' >= ? AND '+dateColumn+' < ? AND r.submitted<=?')
    .all(...allowed,from,to,asOf) as unknown as Review[];
  const rows=source.map(row=>({
    ...reviewContent(row),id:row.id,invitationId:row.id,bookingId:String(row.booking),showId:String(row.show),venue:row.venue,
    bookingReference:row.ref,performanceDate:row.date,invitationType:row.kind,submittedAt:new Date(row.submitted).toISOString(),
    moderationStatus:row.status,displayName:row.display,featured:!!row.featured,verifiedGuest:!!row.verified,unpublishedAt:null,
  }));
  const sentInvitations=db().prepare(`SELECT CAST(i.booking AS TEXT) bookingId,CAST(i.show AS TEXT) showId,i.venue,i.ref bookingReference
    FROM review_invitations i JOIN message_deliveries d ON d.outbox_id=i.delivery`+scope+sentColumn+' >= ? AND '+sentColumn+` < ?
    AND i.kind='automated_verified' AND d.state='delivered' AND i.issued<=?`).all(...allowed,from,to,asOf) as unknown as MonthlyReviewInvitation[];
  const args={...filters,rows,sentInvitations,asOf:new Date(asOf).toISOString(),month,venue:venue as 'all'|Venue,basis:basis as 'submission'|'performance'};
  const report=buildMonthlyGuestReviewReport(args);
  const selected=new Set(selectMonthlyReviewRows(args).rows.map(r=>r.id));
  const reviews=rows.filter(r=>selected.has(r.id)).sort((a,b)=>b.submittedAt.localeCompare(a.submittedAt));
  const shows=db().prepare(`SELECT CAST(s.id AS TEXT) id,s.date,s.time,s.venue,'' name FROM shows s WHERE s.venue IN (`+marks(allowed)+`)
    AND ((s.date>=? AND s.date<?) OR EXISTS(SELECT 1 FROM review_invitations i WHERE i.show=s.id AND i.issued<=? AND i.expires>=?))`)
    .all(...allowed,first,last,asOf,Date.parse(range.from)) as unknown as ReviewAnalyticsShow[];
  const attended=db().prepare(`SELECT CAST(b.id AS TEXT) bookingId,CAST(s.id AS TEXT) showId FROM bookings b JOIN shows s ON b.show_id=s.id
    WHERE s.venue IN (`+marks(allowed)+`) AND s.date>=? AND s.date<? AND b.archived=0 AND b.imported=0
    AND b.status IN('confirmed','checked_in') AND b.payment IN('deposit_paid','fully_paid','comp_vip')
    AND datetime(s.date||'T'||substr(s.time,1,5)||':00+02:00')<datetime(?/1000,'unixepoch')
    AND EXISTS(SELECT 1 FROM tickets t WHERE t.booking_id=b.id AND t.status='checked_in')`)
    .all(...allowed,first,last,asOf) as unknown as {bookingId:string;showId:string}[];
  const rule=db().prepare(`SELECT enabled,activation,${reviewDelaySql} days FROM message_rules WHERE topic='post-show-review'`).get();
  const analytics=calculateReviewAnalytics({reviews,shows,asOf:args.asOf,
    filters:{venue:args.venue,performanceId:'',performanceFrom:'',performanceTo:'',submittedFrom:'',submittedTo:''},
    workflow:{enabled:!!rule?.enabled,activatedAt:rule?.activation?new Date(Number(rule.activation)).toISOString():null,
      timingOffsetDays:Number(rule?.days??1)},
    evidence:{attended,invitations:sentInvitations,sent:sentInvitations}});
  return {report,analytics,reviews,allowed};
}
