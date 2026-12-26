import {notifySubmittedReview} from './communications-review-notices';
import {pausedFor} from './communications-pauses';
import {randomUUID} from 'node:crypto';
import {
  canPublishReview,getAnonymousReviewIdentityWarnings,getReviewEligibilityReason,getReviewGuestType,
  reviewInvitationLifetimeDays,validateReviewSubmission,type ReviewPublicationMode,type ReviewModerationStatus,
} from '@/lib/reviews/reviews';
import {manualReviewInvitationLimitPerHour,validateManualReviewRecipient} from '@/lib/reviews/manualReviewInvitations';
import {buildImmediateReviewSubject} from '@/lib/reviews/reviewNotificationSubject';
import {assertStaffAvailable} from './maintenance';
import {expectInput,type Access} from './access';
import {settings} from './availability';
import {atomic,audit,db} from './db';
import {format,guestInboxSql} from './guest-copy';
import {staffVenues} from './staff';
import type {Actor,Venue} from './common';

const day=86_400_000;
type Input=Record<string,unknown>;
type Candidate={
  ref:string;actor:string;booking:number;show:number;date:string;time:string;venue:Venue;
  name:string;email:string;status:string;payment:string;attended:number;
};
type Invitation=Candidate&{
  id:string;kind:'automated_verified'|'manual_email'|'manual_link';verified:number;display:string;issued:number;expires:number;
};
type Submission=NonNullable<ReturnType<typeof validateReviewSubmission>['value']>&{privacyRequested:boolean};
export type Review=Invitation&{
  content:string;status:ReviewModerationStatus;submitted:number;revision:number;mode:ReviewPublicationMode;
  featured:number;published:number|null;contacted:number|null;note:string;alert:string;
};
export function installReviews(){
  db().exec(`CREATE TABLE IF NOT EXISTS review_preferences(
    actor TEXT PRIMARY KEY,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS review_invitations(
    id TEXT PRIMARY KEY,booking INTEGER NOT NULL UNIQUE REFERENCES bookings,ref TEXT NOT NULL,
    show INTEGER NOT NULL REFERENCES shows,venue TEXT NOT NULL,date TEXT NOT NULL,time TEXT NOT NULL,
    actor TEXT NOT NULL,email TEXT NOT NULL,name TEXT NOT NULL,display TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN('manual_link','manual_email','automated_verified')),
    verified INTEGER NOT NULL CHECK(verified IN(0,1)),issued INTEGER NOT NULL,expires INTEGER NOT NULL,
    issuer TEXT NOT NULL,delivery INTEGER UNIQUE REFERENCES message_deliveries,
    CHECK((kind='manual_link')=(delivery IS NULL)),CHECK(verified=0 OR kind='automated_verified')
  );
  CREATE INDEX IF NOT EXISTS review_inbox ON review_invitations(actor,issued);
  CREATE INDEX IF NOT EXISTS review_window ON review_invitations(venue,date);
  CREATE TABLE IF NOT EXISTS guest_reviews(
    id TEXT PRIMARY KEY REFERENCES review_invitations,submitted INTEGER NOT NULL,
    content TEXT NOT NULL CHECK(json_valid(content)),alert TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL DEFAULT 'needs_review' CHECK(status IN('needs_review','not_published','published')),
    mode TEXT CHECK(mode IN('named','anonymous')),published INTEGER,featured INTEGER NOT NULL DEFAULT 0 CHECK(featured IN(0,1)),
    contacted INTEGER,note TEXT NOT NULL DEFAULT '',
    CHECK((status='published')=(mode IS NOT NULL)),CHECK((status='published')=(published IS NOT NULL)),
    CHECK(featured=0 OR status='published')
  );
  CREATE INDEX IF NOT EXISTS review_queue ON guest_reviews(status,submitted);
  CREATE TABLE IF NOT EXISTS review_replies(
    delivery INTEGER PRIMARY KEY REFERENCES message_deliveries,review TEXT NOT NULL REFERENCES guest_reviews,
    author TEXT NOT NULL,signed TEXT NOT NULL,sent INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reply_history ON review_replies(review,sent);
  CREATE TRIGGER IF NOT EXISTS preserve_review BEFORE UPDATE OF id,content,submitted,alert ON guest_reviews
    BEGIN SELECT RAISE(ABORT,'Review content is final'); END;
  CREATE TRIGGER IF NOT EXISTS preserve_invitation BEFORE UPDATE ON review_invitations
    BEGIN SELECT RAISE(ABORT,'Review invitation is final'); END;
  CREATE TRIGGER IF NOT EXISTS preserve_reply BEFORE UPDATE ON review_replies
    BEGIN SELECT RAISE(ABORT,'Review reply is final'); END;
  CREATE TRIGGER IF NOT EXISTS retain_review BEFORE DELETE ON guest_reviews
    BEGIN SELECT RAISE(ABORT,'Review is retained'); END;
  CREATE TRIGGER IF NOT EXISTS retain_invitation BEFORE DELETE ON review_invitations
    BEGIN SELECT RAISE(ABORT,'Review invitation is retained'); END;
  CREATE TRIGGER IF NOT EXISTS retain_reply BEFORE DELETE ON review_replies
    BEGIN SELECT RAISE(ABORT,'Review reply is retained'); END;`);
}

export function reviewPreference(actor:string){
  const row=db().prepare('SELECT enabled,revision FROM review_preferences WHERE actor=?').get(actor);
  return {enabled:!row||!!row.enabled,revision:Number(row?.revision??0)};
}
function savePreference(actor:string,input:Input){
  const before=reviewPreference(actor);
  expectInput(typeof input.enabled==='boolean','Choose a preference.');
  expectInput(before.revision===input.revision,'Preferences changed. Refresh before saving.',409);
  if(before.enabled===input.enabled)return;
  db().prepare(`INSERT INTO review_preferences VALUES(?,?,?) ON CONFLICT(actor) DO UPDATE SET
    enabled=excluded.enabled,revision=excluded.revision`).run(actor,Number(input.enabled),before.revision+1);
  audit(actor,'review.preference',actor,{enabled:input.enabled,revision:before.revision+1});
}
const ordersExist=()=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders' AND type='table'").get();
const candidates=`SELECT o.ref,o.actor,b.id booking,b.status,b.payment,b.show_id show,s.date,s.time,s.venue,
  EXISTS(SELECT 1 FROM tickets t WHERE t.booking_id=b.id AND t.status='checked_in') attended,
  json_extract(b.details,'$.customer.email') email,json_extract(b.details,'$.customer.name') name
  FROM guest_orders o JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref JOIN shows s ON s.id=b.show_id
  WHERE b.imported=0 AND b.archived=0 AND ${guestInboxSql} AND b.status IN ('confirmed','checked_in')
  AND b.payment IN ('deposit_paid','fully_paid','comp_vip') AND s.status NOT IN ('cancelled','archived')`;
function eligible(row:Candidate,now:number){
  return getReviewEligibilityReason({archivedAt:null,bookingReference:row.ref,bookingStatus:row.status,paymentStatus:row.payment,
    showDate:row.date,showTime:row.time},new Date(now))===null;
}
function candidate(ref:string,now:number){
  const row=ordersExist()?db().prepare(candidates+' AND b.ref=?').get(ref) as unknown as Candidate:undefined;
  return row&&eligible(row,now)?row:null;
}
function matches(invitation:Invitation,now:number){
  const current=candidate(invitation.ref,now);
  return current&&current.booking===invitation.booking&&current.show===invitation.show&&current.date===invitation.date&&
    current.time===invitation.time&&current.venue===invitation.venue&&current.actor===invitation.actor&&
    current.email===invitation.email&&current.name===invitation.name&&(!invitation.verified||current.attended);
}
// The switch and immutable change event commit together. Older revisions only
// stored the switch and used the released one-day default.
export const reviewDelaySql=`coalesce((SELECT json_extract(e.data,'$.timingOffsetDays')
  FROM events e WHERE e.target='post-show-review' AND e.action='notification.changed'
    AND json_extract(e.data,'$.revision')=message_rules.revision ORDER BY e.id DESC LIMIT 1),1)`;
export function reviewSchedule(now:number,activation:number,cutoff:number,timingOffsetDays:number){
  if(!ordersExist())return [];
  // Match the release's elapsed 24-hour periods. Only two SAST dates can
  // intersect the current period, even for a seven-day delay.
  const latest=now-day*timingOffsetDays;
  const rows=db().prepare(candidates+` AND s.date BETWEEN date(?/1000,'unixepoch','+2 hours')
    AND date(?/1000,'unixepoch','+2 hours')
    AND NOT EXISTS(SELECT 1 FROM review_invitations i WHERE i.booking=b.id)
    AND NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.ref=b.ref AND d.topic='post-show-review')
    ORDER BY s.date,s.time,b.id`).all(latest-day,latest) as unknown as Candidate[];
  return rows.filter(row=>{
    const show=Date.parse(row.date+'T'+row.time.slice(0,5)+':00+02:00');
    return show>=activation&&show+day*timingOffsetDays<=cutoff&&Math.floor((now-show)/day)===timingOffsetDays&&eligible(row,now);
  });
}

// Keep the approved wording from automatedWorkflows without importing live clients.
export const invitationText=`Dear {{customerName}},

Thank you for joining us for {{showName}}.

We hope your evening with Zingara was filled with a little magic, a little mischief, and plenty to remember.

We'd love to hear about your experience. Your feedback means a great deal to our team and helps us continue creating unforgettable evenings for our guests.

Rate your Zingara experience:

{{reviewUrl}}

Thank you for being part of the Zingara experience. We hope to welcome you back again soon.

The Zingara Team`;
function file(row:Pick<Candidate,'ref'|'booking'|'actor'|'show'>,topic:'post-show-review'|'review-reply',now:number,
  body:ReturnType<typeof format>|null,reason?:string){
  const envelope=body?{...body,from:{...body.from,name:'Zingara'}}:null;
  const id=db().prepare('INSERT INTO outbox(booking_id,topic,payload) VALUES(?,?,?)')
    .run(row.booking,topic,JSON.stringify({ref:row.ref,show:row.show})).lastInsertRowid;
  db().prepare('INSERT INTO message_deliveries VALUES(?,?,?,?,?,?,?,?,1,?)')
    .run(id,row.ref,topic,row.show,row.actor,body?'delivered':'suppressed',envelope?JSON.stringify(envelope):null,now,reason??null);
  return id;
}
export function reviewDisposition(row:Candidate,now:number){
  const recipient=validateManualReviewRecipient({action:'send_email',email:row.email,name:row.name}).value;
  const reason=pausedFor(row.booking,'post_show_review',now)?'Email operational updates are temporarily paused.':
    !recipient?'Recipient unavailable.':!reviewPreference(row.actor).enabled?'Review invitations declined.':null;
  return {recipient,reason};
}
function issue(row:Candidate,kind:Invitation['kind'],issuer:string,now:number){
  const {recipient,reason}=reviewDisposition(row,now);
  if(!recipient||reason){
    expectInput(kind==='automated_verified','This booking cannot receive review invitations.',409);
    file(row,'post-show-review',now,null,reason??'Recipient unavailable.');
    return null;
  }
  const id=randomUUID(),url='http://localhost:4270/communications/reviews/guest?invitation='+id;
  const verified=getReviewGuestType({checkedIn:!!row.attended,invitationType:kind})==='verified';
  const show=settings().showTitle;
  const lines=invitationText.split('\n').map(line=>line.replace(/\{\{(customerName|showName|reviewUrl)\}\}/g,
    (_,name)=>name==='customerName'?recipient.name:name==='showName'?show:url));
  const delivery=kind==='manual_link'?null:file(row,'post-show-review',now,format(row.email,'Rate your Zingara experience',lines,{
    includeAgePolicy:false,htmlBody:lines.filter(line=>line!==url),cta:{label:'RATE YOUR EXPERIENCE',url},
  }));
  db().prepare('INSERT INTO review_invitations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,row.booking,row.ref,row.show,row.venue,
    row.date,row.time,row.actor,row.email,row.name,recipient.publicDisplayName,kind,Number(verified),now,now+reviewInvitationLifetimeDays*day,issuer,delivery);
  audit(issuer,'review.invited',id,{kind,verified,delivery:delivery===null?null:Number(delivery)});
  return id;
}
// Called only inside the same IMMEDIATE transaction as the rest of the outbox.
export function inviteDue(now:number,rows:Candidate[],result:{delivered:number;suppressed:number}){
  for(const row of rows){
    if(issue(row,'automated_verified','local-scheduler',now))result.delivered++;
    else result.suppressed++;
  }
}
export function reviewVenues(user:Actor){
  const venues=staffVenues(user,'communications:manage');
  expectInput(venues.length,'Communications access required.',403);
  return venues;
}
function manual(user:Actor,input:Input,now:number){
  const venues=reviewVenues(user);
  const row=typeof input.ref==='string'&&candidate(input.ref.trim().toUpperCase(),now);
  expectInput(row&&venues.includes(row.venue),'No eligible completed booking found.',404);
  const used=db().prepare("SELECT count(*) n FROM review_invitations WHERE issuer=? AND kind<>'automated_verified' AND issued>?").get(user.id,now-3600000);
  expectInput(Number(used?.n)<manualReviewInvitationLimitPerHour,'Invitation limit reached. Try again later.',429);
  expectInput(!db().prepare('SELECT 1 FROM review_invitations WHERE booking=?').get(row.booking),'This booking already has an invitation.',409);
  return {invitation:issue(row,input.action==='link'?'manual_link':'manual_email',user.id,now)};
}
export function guestInvitations(user:Actor,id?:string,now=Date.now()){
  const rows=db().prepare(`SELECT i.*,r.submitted FROM review_invitations i LEFT JOIN guest_reviews r ON r.id=i.id
    WHERE i.actor=? AND (?='' OR i.id=?) ORDER BY i.issued DESC`).all(user.id,id??'',id??'') as unknown as (Invitation&{submitted:number|null})[];
  return rows.map(row=>({
    id:row.id,ref:row.ref,venue:row.venue,date:row.date,time:row.time,verified:!!row.verified,
    state:row.submitted!==null?'submitted':now>=row.expires?'expired':now<row.issued||!matches(row,now)?'unavailable':'ready',
  }));
}
function submit(user:Actor,input:Input,now:number){
  const row=db().prepare('SELECT * FROM review_invitations WHERE id=? AND actor=?').get(String(input.id),user.id) as unknown as Invitation;
  expectInput(row,'Review invitation unavailable.',404);
  expectInput(now>=row.issued&&now<row.expires&&matches(row,now),'This invitation is no longer available.',410);
  expectInput(!db().prepare('SELECT 1 FROM guest_reviews WHERE id=?').get(row.id),'Your review has already been received.',409);
  expectInput(typeof input.privacyRequested==='boolean'&&typeof input.contactRequested==='boolean','Choose a privacy and contact preference.');
  for(const key of ['rating','ambienceRating','valueRating','serviceRating','foodRating'])
    expectInput(Number.isInteger(input[key]),'Choose all five ratings.');
  const result=validateReviewSubmission({rating:input.rating,ambienceRating:input.ambienceRating,valueRating:input.valueRating,
    serviceRating:input.serviceRating,foodRating:input.foodRating,privacyRequested:input.privacyRequested,
    publicationConsent:false,contactRequested:input.contactRequested,reviewText:input.reviewText});
  expectInput(result.value,result.error??'Check your review.');
  const alert=buildImmediateReviewSubject({publicDisplayName:row.display,rating:result.value.rating,reviewPrivacyRequested:input.privacyRequested});
  db().prepare('INSERT INTO guest_reviews(id,submitted,content,alert) VALUES(?,?,?,?)').run(row.id,now,JSON.stringify(result.value),alert);
  audit(user.id,'review.submitted',row.id,{policy:result.value.publicationPolicyVersion});
  notifySubmittedReview(now);
}
export function reviewContent(row:Review):Submission{return JSON.parse(row.content)}
export const reviewSelect=`SELECT i.*,r.content,r.submitted,r.status,r.revision,r.mode,r.published,r.featured,r.contacted,r.note,r.alert
  FROM review_invitations i JOIN guest_reviews r ON i.id=r.id`;
export function publication(row:Review){
  const content=reviewContent(row);
  const warnings=getAnonymousReviewIdentityWarnings(content.reviewText,row.display);
  return {
    named:canPublishReview({...content,status:row.status,action:'publish'}),
    anonymous:canPublishReview({...content,status:row.status,action:'publish_anonymous'})&&!warnings.length,
    warnings,
  };
}
function moderate(user:Actor,input:Input,now:number,venues:string[]){
  const row=db().prepare(reviewSelect+' WHERE i.id=?').get(String(input.id)) as unknown as Review;
  expectInput(row&&venues.includes(row.venue),'Review unavailable.',404);
  expectInput(row.revision===input.revision,'This review changed. Refresh before saving.',409);
  const note=typeof input.note==='string'?input.note.trim():'';
  expectInput(note.length<=1000,'Notes can contain up to 1000 characters.');
  let {featured,status,mode,published,contacted}=row;
  const action=input.action;
  if(action==='reply'){
    expectInput(matches(row,now),'The booking or recipient has changed.',409);
    expectInput(!pausedFor(row.booking,'booking_feedback',now),'Email operational updates are temporarily paused.',409);
    const message=typeof input.message==='string'?input.message.trim():'';
    expectInput(message&&message.length<=4000,'Enter a reply of up to 4000 characters.');
    const body=format(row.email,'A reply from Zingara about your review',[
      'Hi '+(row.name.trim().split(/\s+/)[0]||'there')+',','',message,'',user.name,'bookings@zingara.co.za',
    ],{includeAgePolicy:false,heading:'A reply from Zingara'});
    contacted=contacted??now;
    const delivery=file(row,'review-reply',now,body);
    db().prepare('INSERT INTO review_replies VALUES(?,?,?,?,?)').run(delivery,row.id,user.id,user.name,now);
  }else if(action==='contact'){
    expectInput(!contacted,'Contact already recorded.',409);
    contacted=now;
  }else if(action==='undo_contact'){
    expectInput(contacted&&!db().prepare('SELECT 1 FROM review_replies WHERE review=?').get(row.id),'Reply contact cannot be undone.',409);
    contacted=null;
  }else if(action==='feature'||action==='unfeature'){
    expectInput(status==='published'&&!!featured===(action==='unfeature'),'Check the publication status.',409);
    featured=Number(!featured);
  }else if(action==='publish'||action==='publish_anonymous'||action==='unpublish'||action==='do_not_publish'){
    expectInput(canPublishReview({...reviewContent(row),status,action}),'The review or privacy preference does not permit this action.',409);
    if(action==='publish_anonymous')expectInput(publication(row).anonymous,'Identifying details prevent anonymous publication.',409);
    status=action==='publish'||action==='publish_anonymous'?'published':'not_published';
    published=status==='published'?now:null;
    mode=action==='publish'?'named':action==='publish_anonymous'?'anonymous':null;
    featured=0;
  }else expectInput(false,'Choose a review action.');
  db().prepare(`UPDATE guest_reviews SET revision=revision+1,featured=?,status=?,mode=?,published=?,contacted=?,note=? WHERE id=?`)
    .run(featured,status,mode,published,contacted,note||row.note,row.id);
  audit(user.id,'review.'+action,row.id,{revision:row.revision+1,before:row.status,after:status,mode,featured});
}
export function actOnReview(access:Access,input:Input,now=Date.now()){
  const {user}=access;
  const guest=input.action==='preference'||input.action==='submit';
  return atomic(()=>{
    if(!guest)assertStaffAvailable(user);
    if(input.action==='preference')savePreference(user.id,input);
    else if(input.action==='submit')submit(user,input,now);
    else if(input.action==='invite'||input.action==='link')return manual(user,input,now);
    else{
      const venues=reviewVenues(user);
      if(input.action==='bulk'){
        expectInput(Array.isArray(input.items)&&input.items.length>0&&input.items.length<=50,'Select up to 50 reviews.');
        for(const item of input.items){
          expectInput(item&&(item.action==='publish'||item.action==='publish_anonymous'),'Choose a publication mode.');
          moderate(user,item,now,venues);
        }
      }else moderate(user,input,now,venues);
    }
    return {saved:true};
  },guest?access.check:access.checkFresh);
}
