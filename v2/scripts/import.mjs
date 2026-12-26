import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,readFileSync,realpathSync,linkSync,unlinkSync,mkdirSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';

process.umask(0o077);
const source=realpathSync(process.argv[2]);
assert.ok(existsSync(path.join(source,'supabase/.temp/project-ref')) && !existsSync('../supabase/.temp/project-ref'));
mkdirSync('.state',{recursive:true,mode:0o700});
assert.equal(realpathSync('.state'),path.resolve('.state'));
const target='.state/preview.sqlite';
assert(!existsSync(target),'Refusing to replace a persistent database.');
const sql=readFileSync('scripts/snapshot.sql','utf8');
let snapshot;
try {
  const response=execFileSync('supabase',['db','query','--linked','--dns-resolver','https','--output','json','--',sql],
    {cwd:source,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:48_000_000,timeout:65000});
  snapshot=JSON.parse(response).rows[0].projection;
} catch(e) {
  // Never print the CLI command, data, connection details or full error.
  const code=String(e.stderr || '').split('\n').map(s=>s.slice(0,190)).filter(line=>/error|failed|timeout|connect|^SQLSTATE/i.test(line)).map(line=>line.replace(/postgres[^ ]*|https?:[^ ]+|[a-zA-Z0-9_-]{16,}/g,'[redacted]')).slice(0,2).join(' ');
  throw Error('Read-only projection failed. '+(code || e.code || (String(e.status)+" "+e.name)));
}
assert.equal(snapshot.readonly,'on');
// Reject unexpected values rather than retaining newly introduced opaque fields.
const zoneNames={'Golden Circle':'golden-circle','Middle Ring':'middle-ring','Royal Booths':'royal-booths','Private Booths':'royal-booths','Royal Balcony':'royal-balcony','Full Show Buyout':'buyout'};
const zone=x=>zoneNames[x]??x;
const zones=['golden-circle','middle-ring','royal-booths','royal-balcony','elevated-stage'];
const clean=(object,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(object,k)).map(k=>[k,object[k]]));
const project=(object,keys)=>Object.fromEntries(Object.entries(clean(object,zones)).map(([k,v])=>[k,clean(v,keys)]));
const config=snapshot.settings;
config.zonePricing=project(config.zonePricing,['enabled','price','maxSeats','maxTables','depositMode','depositAmount','depositPercentage']);
for(const venue of ['cape-town','johannesburg']){
  config.bookingLimits[venue]=project(config.bookingLimits[venue],['maxGuests','minGuests']);
  config.operationalSettings.publicBookings[venue]=clean(config.operationalSettings.publicBookings[venue],['enabled','opensAt','sameDayCutoffEnabled','sameDayCutoffTime']);
}
for(const key of [config.bookingLimits,config.operationalSettings.publicBookings])assert.deepEqual(Object.keys(key).sort(),['cape-town','johannesburg']);
const safe=json=>{
  const out=JSON.stringify(json);
  if(/@|https?:|[0-9a-f]{8}-[0-9a-f]{4}-|[a-z0-9]{28,}/i.test(out))throw Error('Unexpected private field');
  return out;
};
const temp='.state/import-'+randomBytes(8).toString('hex');
const db=new DatabaseSync(temp);
chmodSync(temp,0o600);
const names=['Ari','Jordan','Skye','Alex','Kai','Eden','Sam','Sasha','River','Morgan','Luca','Dani','Rowan','Charlie','Cameron','Jules','Charlie','Avery','Bea','Remy'];
const surnames=['Stone','Jacobs','Botha','West','Meyer','Naidoo','Singh','Ross','Khan','Dube','Hart','Field','Green','James','Smit','Peters','White','Molefe','Smith','Lee','Cole','Adams','Reed'];
const entityNames=['shows','customers','bookings','tables','receipts','tickets'];
const refSet=new Set();
function reference(){
  let ref;
  do {ref='ZNG-'+randomBytes(3).toString('hex').toUpperCase()} while(refSet.has(ref));
  refSet.add(ref);
  return ref;
}
try{
  db.exec(readFileSync('lib/schema.sql','utf8'));
  db.exec(readFileSync('lib/indexes.sql','utf8'));
  db.exec('BEGIN');
  db.prepare("INSERT INTO environment VALUES('zingara-2-local',?,?)").run(snapshot.at,safe(config));
  const insert=(key,fields,convert)=>{
    const stmt=db.prepare('INSERT INTO '+key+'('+fields+') VALUES('+fields.split(',').map(()=>'?').join(',')+')');
    for(const row of snapshot[key]){
      const values=convert(row);
      if(values.some(value=>typeof value==='string' && /@|https?:|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value)))throw Error('Unexpected identifier');
      stmt.run(...values);
    }
  };
  insert('shows','id,venue,date,time,status,buyout,pricing,controls,allocation',([id,v,d,t,status,buyout,p,controls,allocation])=>
    [id,v,d,t,status,buyout,safe({...p,zonePrices:clean(p.zonePrices??{},zones)}),safe(clean(controls,zones)),safe(allocation)]);
  insert('customers','id,name,company',([id,company])=>[id,names[id%names.length]+' '+surnames[Math.floor(id/names.length)%surnames.length],company]);
  insert('bookings','id,ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance,subtotal,gratuity,discount,addons,archived,created,imported,details',row=>{
    const [id,show,customer,source,party,status,payment,section,entitlements,...money]=row;
    const [origin,corporate]=money.splice(-2);
    assert(entitlements.every(e=>zones.includes(e.zoneId)&&Number.isInteger(e.pax)));
    return [id,reference(),show,customer,source,party,status,payment,zone(section),safe(entitlements),...money,1,safe({origin,corporate})];
  });
  insert('tables','id,show_id,code,zone,capacity,status,booking_id,parent_id,physical,configured,override,scope,custom_price',([id,show,code,section,...rest])=>[id,show,code??'Unmapped '+id,zone(section)??'unmapped',...rest]);
  insert('receipts','booking_id,amount,fee,status',row=>row);
  insert('tickets','booking_id,status',row=>row);
  const counts=entityNames.map(key=>db.prepare('SELECT count(*) n FROM '+key).get().n);
  const totals=db.prepare('SELECT sum(total),sum(paid),sum(balance),(SELECT sum(amount) FROM receipts) FROM bookings').get();
  if([...counts,...Object.values(totals)].some((v,i)=>v!==snapshot.checks[i]))throw Error('Source reconciliation failed');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  db.exec('COMMIT');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  db.close();
  linkSync(temp,target);
  console.log({acquired:snapshot.at,counts:Object.fromEntries(entityNames.map((k,i)=>[k,counts[i]])),reconciled:true});
} finally {unlinkSync(temp)}
