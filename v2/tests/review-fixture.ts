import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,realpathSync} from 'node:fs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import {actOnReview,guestInvitations} from '../lib/communications-reviews';

export function seedReview(){
  assert.ok(process.env.Z2_QA==='1'&&existsSync('.state/isolated-qa')&&!existsSync('.state/preview.sqlite'));
  const store=db();
  assert.equal(store.prepare('PRAGMA database_list').get()?.file,realpathSync('.state/qa.sqlite'));
  const shows=store.prepare(`SELECT id,venue,date FROM shows WHERE date>date('now','+12 days') AND status='active'
    AND buyout=0 AND date NOT LIKE '%-12-31' ORDER BY id DESC`).all();
  const access={user:{id:'owner',name:'Owner',role:'owner' as const},check(){},checkFresh(){}};
  for(const show of shows){
    const draft={kind:'booking' as const,showId:Number(show.id),venue:show.venue as 'cape-town'|'johannesburg',
      guests:3,zone:'golden-circle' as const,first:'Lake',last:'Guest',email:'review@example.invalid',phone:'+27 82 123 4567',
      company:'',callback:false,attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
    let review;
    try{review=reviewGuest(draft)}catch{continue}
    if(!review.summary.balance)continue;
    const {ref}=placeGuest('owner',draft,randomUUID(),review.version,true);
    const later=Date.parse(String(show.date)+'T19:00:00+02:00')+86400000;
    actOnReview(access,{action:'link',ref},later);
    const {id}=guestInvitations(access.user,undefined,later).find(row=>row.ref===ref)!;
    actOnReview(access,{action:'submit',id,rating:4,foodRating:5,ambienceRating:4,valueRating:3,serviceRating:4,
      privacyRequested:true,contactRequested:false,reviewText:'A lovely evening in the tent with excellent service.'},later);
    return {id,ref};
  }
  throw Error('No qualifying QA fixture');
}
