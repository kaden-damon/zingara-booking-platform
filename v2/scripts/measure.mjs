// Run once across distinct QA records. Never prints customer data or references.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {db} from '../lib/db.ts';
import {performanceById,performances,shows} from '../lib/availability.ts';
import {readFloor} from '../lib/floor-store.ts';
import {lookup,register} from '../lib/register.ts';

assert.equal(process.env.Z2_QA,'1','Use only the isolated QA database.');
const store=db();
assert.match(store.prepare('PRAGMA database_list').get().file,/\/\.state\/qa\.sqlite$/);
store.exec('PRAGMA query_only=ON');
const at=new Date(store.prepare('SELECT acquired FROM environment').get().acquired);
const round=n=>Number(n.toFixed(3));
const times=new Map();
function measure(name,run) {
  const start=performance.now();
  const value=run();
  if (!times.has(name)) times.set(name,[]);
  times.get(name).push(performance.now()-start);
  return value;
}
const owner={id:'local-measurement',role:'owner',name:'Owner'};
const available=[];
for (const venue of ['cape-town','johannesburg']) {
  available.push(...measure('calendar '+venue,()=>performances(venue,at)));
}
for (const show of available) {
  const detail=measure('availability',()=>performanceById(show.id,at));
  assert.deepEqual(detail,show);
  const result=measure('venue, show, deposit',()=>register({venue:show.venue,show:String(show.id),payment:'deposit_paid'}));
  assert.ok(result.rows.length<=20 && result.rows.every(row=>row.show_id===show.id && row.venue===show.venue && row.payment==='deposit_paid'));
}
const registerPage=measure('register page 1',()=>register({}));
for(const booking of registerPage.rows){
  const exact=measure('reference search',()=>register({q:booking.ref}));
  assert.ok(exact.rows.some(row=>row.id===booking.id));
  const record=measure('details',()=>lookup(booking.ref));
  assert.equal(record.booking.balance,booking.balance);
}
let tables=0;
let unmapped=0;
for(const show of shows()){
  const plan=measure('floor',()=>readFloor(owner,show.id));
  tables+=plan.units.length;
  if(!plan.units.length)unmapped++;
}
const results={};
for (const [name,values] of times){
  values.sort((a,b)=>a-b);
  const percentile=p=>round(values[Math.ceil(p*values.length)-1]);
  results[name]=values.length===1?{ms:round(values[0])}:{n:values.length,p50ms:percentile(0.5),p95ms:percentile(0.95)};
}
console.log(JSON.stringify({results,tables,unmapped,peakProcessMiB:round(process.resourceUsage().maxRSS/1024)},null,2));
store.close();
// Warm isolated reads on the fixed anonymised snapshot, including result materialisation.
const budgets={availability:2,'venue, show, deposit':3,'reference search':8,details:1.5,floor:12};
for(const [name,ms] of Object.entries(budgets)){
  assert.ok(results[name]?.p95ms<=ms,name+' p95 exceeded '+ms+' ms or yielded too few records');
}
