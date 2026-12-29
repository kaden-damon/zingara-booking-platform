import test from 'node:test';
import assert from 'node:assert/strict';
import {money,zones,type Performance,type Zone} from '../lib/common';
import {tentChannel,tentContext,tentReply} from '../lib/tent';

const show:Performance={
  id:27,venue:'johannesburg',date:'2099-01-07',time:'19:30',status:'active',buyout:0,
  eligible:true,bookable:true,fullOnly:false,twoLimit:false,
  offers:(Object.keys(zones) as Zone[]).map((zone,i)=>({
    zone,name:zones[zone],price:123456+i,open:i!==2,min:1,max:8,remaining:[9,2,0,5][i],
  })),
};
const context=tentContext(show,3,'middle-ring');
const session='isolated-context';
const select={type:'select',channel:tentChannel,session,zone:'golden-circle'};

test('Guest presentation uses exact offer cents, show context and party eligibility',()=>{
  assert.match(context.label,/Joburg.*2099.*19:30.*3 guests/);
  assert.equal(context.offers[0].price,money(123456));
  assert.equal(context.offers[0].cents,123456);
  assert.deepEqual(context.offers.map(o=>o.allowed),[true,false,false,true]);
  assert.equal(context.offers[2].availability,'Sold out');
  assert.equal(context.selected,'');
  assert.equal(tentContext(show,2,'middle-ring').selected,'middle-ring');
  for(const n of [0,1.5,9,NaN])assert.ok(tentContext(show,n,'').offers.every(o=>!o.allowed));
  for(const disabled of [{bookable:false},{twoLimit:true}]){
    assert.ok(tentContext({...show,...disabled},2,'').offers.every(o=>!o.allowed));
  }
  const bad=tentContext({...show,offers:[{...show.offers[0],price:0}]},2,'');
  assert.equal(bad.offers[0].allowed,false);
  assert.equal(bad.offers[0].cents,null);
  assert.equal(tentReply({...select,zone:'royal-balcony'},session,bad),undefined);
});

test('Only a zone from the current eligible offers crosses the return boundary',()=>{
  assert.deepEqual(tentReply(select,session,context),{type:'select',zone:'golden-circle'});
  for(const change of [{zone:'middle-ring'},{zone:'royal-booths'},{zone:'__proto__'},{zone:'chair'},
    {session:'old'},{channel:'other'},{type:'pay'},{table:1},{seat:5},{guests:1},{price:1}]){
    assert.equal(tentReply({...select,...change},session,context),undefined);
  }
  for(const type of ['presented','cancel','error']){
    assert.deepEqual(tentReply({type,session,channel:tentChannel},session,context),{type});
  }
});
