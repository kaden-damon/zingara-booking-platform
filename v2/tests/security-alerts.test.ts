import test from 'node:test';
import assert from 'node:assert/strict';
import {authStore,installAuth} from '../lib/auth-store';
import {atomic,audit,db} from '../lib/db';
import {securityActivity} from '../lib/settings';
import {acknowledge,auditLog} from '../lib/audit';
import {changeStaff} from '../lib/staff';
import {changePreview} from '../lib/scam-access';
import {securityAlertLabel} from '../lib/security-alerts';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=access('owner'),manager=access('manager'),staff=access('staff');
for(const {user} of [owner,manager,staff])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'fiction','unused','paired')")
    .run(user.id,user.name,user.role);

test('one alert per crossed limit, fixed labels per scope and no account or code material in the event trail',()=>{
  let now=100000;
  const auth=authStore({db,atomic,audit,key(){throw Error('Unexpected credential lookup')},clock:()=>now});
  const attempts=[
    ['login','sign-in','Sign-in attempts limited'],
    ['login:private-login','sign-in','Sign-in attempts limited'],
    ['factor:private-factor','factor','Authenticator attempts limited'],
    ['passkeys','passkeys','Passkey attempts limited'],
    ['promo:private-promo','promo','Promo code attempts limited'],
    ['other:private-other','other','Requests limited'],
  ];
  for(const [scope,target,label] of attempts){
    auth.limit(scope,1);
    for(let n=0;n<2;n++)assert.throws(()=>auth.limit(scope,1),{status:429});
    const [alert]=securityActivity(owner.user).alerts;
    const [event]=auditLog(owner.user,{category:'security-alerts'}).rows;
    assert.equal(event.target,target);
    assert.equal(event.id,alert.id);
    assert.equal(event.outcome,'blocked');
    assert.equal(alert.label,label);
  }
  const rows=()=>store.prepare("SELECT * FROM events WHERE action='auth.rate-limit'").all();
  assert.equal(rows().length,attempts.length);
  assert.doesNotMatch(JSON.stringify(rows()),/private-/);
  assert.equal(securityAlertLabel('auth.rate-limit','unrecognised private-input'),'Requests limited');
  now+=60001;
  auth.limit('login',1);
  assert.throws(()=>auth.limit('login',1),{status:429});
  assert.equal(rows().length,attempts.length+1);
});

test('owner alerts and filtered audit agree on device, staff and preview changes, with fresh idempotent acknowledgement',()=>{
  changeStaff(owner,{target:'manager',role:'venue-manager',revision:0,version:1,venues:['cape-town']});
  changeStaff(owner,{target:'staff',role:'box-office',revision:0,version:1,venues:['cape-town']});
  changeStaff(owner,{target:'staff',role:'',revision:1,version:1,venues:[]});
  changePreview(owner,{target:'staff',granted:true,revision:0,version:1});
  changePreview(owner,{target:'staff',granted:false,revision:1,version:1});
  audit('manager','auth.passkey-added','private-device-id');
  audit('manager','auth.passkey-removed','private-device-id');
  audit('manager','auth.passkey-verified','manager');
  audit('manager','auth.signed-in','manager');
  const activity=securityActivity(owner.user);
  assert.doesNotMatch(JSON.stringify(activity),/private-device-id|private-login|private-factor/);
  const filter={category:'security-alerts'};
  const latest=()=>auditLog(owner.user,filter).rows;
  const events=latest();
  assert.deepEqual(activity.alerts.map(a=>a.id),events.map(a=>a.id));
  assert.deepEqual(events.slice(0,6).map(e=>e.action),['auth.passkey-removed','auth.passkey-added',
    'verification.preview-revoked','verification.preview-granted','staff.revoked','staff.assigned']);
  assert.ok(events.every(e=>e.alert));
  assert.equal(auditLog(manager.user,filter).rows.length,0);
  assert.throws(()=>securityActivity(manager.user),{status:403});
  assert.throws(()=>acknowledge(manager,events[0].id),{status:403});
  const signIn=auditLog(owner.user,{action:'auth.signed-in'}).rows[0];
  assert.equal(signIn.alert,0);
  assert.throws(()=>acknowledge(owner,signIn.id),{status:404});
  let checks=0;
  assert.throws(()=>acknowledge({...owner,checkFresh(){if(++checks===2)throw Error('Expired')}},events[0].id),/Expired/);
  assert.equal(latest()[0].ack,null);
  for(const {id} of events.slice(0,6)){
    assert.deepEqual(acknowledge(owner,id),{acknowledged:true,replay:false});
    assert.deepEqual(acknowledge(owner,id),{acknowledged:true,replay:true});
  }
  assert.equal(latest().filter(e=>e.ack===owner.user.id).length,6);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='security.acknowledged'").get()?.n,6);
});
