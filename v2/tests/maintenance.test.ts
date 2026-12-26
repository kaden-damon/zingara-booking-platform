import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {defaultPlatformMaintenanceConfig,type PublicMaintenanceScope} from '@/lib/platformMaintenance';
import {maintenanceEstimateMs,maintenanceSecondsRemaining} from '@/lib/maintenanceEstimate';
import {type Access} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {
  assertPublicAvailable,assertStaffAvailable,maintenanceDesk,maintenanceState,publicMaintenance,
  saveMaintenance,staffMaintenance,submitMaintenanceEnquiry,updateMaintenanceEnquiry
} from '../lib/maintenance';
import {staffScreen} from '../lib/maintenance-screen';
import {changeStaff,staffList} from '../lib/staff';
import {changePreview,previewGrants} from '../lib/scam-access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{id:'owner',role:'owner',name:'Local owner'},check(){},checkFresh(){}};
const user=(id:string):Access=>({...owner,user:{id,name:id,role:'reviewer'}});
const guest=user('guest'),staff=user('staff'),admin=user('admin'),preview=user('preview');
for(const {user:{id,name,role}} of [owner,guest,staff,admin,preview])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(id,name,role);
function change(scope:PublicMaintenanceScope|'off',blockStaff=false,form=true){
  const {revision,config}=maintenanceState();
  config.public.enabled=scope!=='off';
  config.public.enquiryFormEnabled=form;
  config.public.scope=scope==='off'?'full':scope;
  config.staff.enabled=blockStaff;
  return saveMaintenance(owner,{revision,config,confirmed:true});
}
const enquiry=(extra:Record<string,unknown>={})=>({revision:maintenanceState().revision,request:randomUUID(),fullName:'Fictional Guest',
  mobile:'000 000 0000',email:'sample@example.invalid',preferredCity:'Cape Town',pax:2,preferredShowDate:'Friday',
  seatingPreference:'Middle Ring',notes:'Local QA',...extra});
const count=(table:string)=>store.prepare('SELECT count(*) n FROM '+table).get()?.n;
const revoked=(check:'check'|'checkFresh',access:Access=owner)=>{
  let calls=0;
  return {...access,[check](){if(++calls===2)throw Error('revoked')}};
};

test('legacy snapshot reads stay inert and default to the exact release messages',()=>{
  assert.deepEqual(maintenanceState(),{revision:0,config:defaultPlatformMaintenanceConfig});
  assert.equal(maintenanceDesk(owner).enquiries.length,0);
  assert.equal(publicMaintenance().message,defaultPlatformMaintenanceConfig.public.message);
  assert.equal(publicMaintenance().heading,"We'll be back shortly!");
  assert.ok(!('enabledBy' in publicMaintenance()));
  assert.ok(!('staff' in publicMaintenance()));
  assertPublicAvailable('booking');assertPublicAvailable('payment');
  assertStaffAvailable(staff.user);
  assert.throws(()=>maintenanceDesk(staff),{status:403});
  assert.throws(()=>submitMaintenanceEnquiry(guest,enquiry()),{status:409});
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name LIKE 'maintenance_%'").get(),undefined);
});
test('only a freshly verified local owner can confirm settings and stale saves fail without changing activation metadata',()=>{
  const {revision,config}=maintenanceState();
  const next={...config,public:{...config.public,enabled:true,enabledAt:'1900-01-01',enabledBy:'Other'}};
  const write={config:next,confirmed:true,revision};
  for(const access of [staff,guest,admin,{...owner,user:{...owner.user,id:'other'}}]){
    assert.throws(()=>saveMaintenance(access,write),{status:403});
  }
  for(const pub of [{enabled:'false'},{contactEmail:'broken'},{scope:'invalid'},{heading:''},{message:''},{enquiryFormEnabled:1}]){
    assert.throws(()=>saveMaintenance(owner,{...write,config:{...next,public:{...next.public,...pub}}}),{status:400});
  }
  assert.throws(()=>saveMaintenance(owner,{...write,confirmed:false}),{status:400});
  const before=count('events');
  assert.throws(()=>saveMaintenance(revoked('checkFresh'),write),/revoked/);
  assert.equal(count('events'),before);
  assert.deepEqual(maintenanceState(),{config,revision});
  const saved=saveMaintenance(owner,write);
  assert.equal(saved.revision,revision+1);
  assert.equal(saved.config.public.enabledBy,owner.user.name);
  const activation=saved.config.public.enabledAt!;
  assert.notEqual(activation,'1900-01-01');
  assert.equal(maintenanceSecondsRemaining(activation,Date.parse(activation)+maintenanceEstimateMs+1),0);
  assert.equal(maintenanceSecondsRemaining(activation,Date.parse(activation)),1800);
  assert.throws(()=>saveMaintenance(owner,write),{status:409});
  assert.throws(()=>store.exec('DELETE FROM maintenance_revisions'),/Immutable/);
  assert.throws(()=>store.exec("UPDATE maintenance_revisions SET config='{}'"),/Immutable/);
  assert.equal(saveMaintenance(owner,{...write,revision:saved.revision}).revision,saved.revision);
  assert.equal(change('bookings').config.public.enabledAt,activation);
  assert.equal(count('maintenance_revisions'),2);
  const off=change('off');
  assert.equal(off.config.public.enabledAt,null);
  assert.equal(off.config.public.enabledBy,null);
});
test('scope gates are independent of staff maintenance, owner recovery and limited preview grants',()=>{
  for(const [target,role] of [['staff','box-office'],['admin','super-admin']]){
    const {version,revision}=staffList(owner.user).find(r=>r.id===target)!;
    changeStaff(owner,{target,role,revision,version,venues:['cape-town']});
  }
  const {version,revision}=previewGrants(owner.user).find(r=>r.id==='preview')!;
  changePreview(owner,{target:'preview',version,revision,granted:true});
  assert.equal(staffMaintenance(staff.user)?.message,'');
  for(const scope of ['bookings','payments','full','off'] as const){
    change(scope,true);
    for(const [action,blocked] of [['payment',scope==='payments'||scope==='full'],['booking',scope==='bookings'||scope==='full']] as const){
      if(blocked)assert.throws(()=>assertPublicAvailable(action),{status:503});
      else assertPublicAvailable(action);
    }
    for(const access of [owner,guest,admin]){
      assertStaffAvailable(access.user);
      assert.equal(staffMaintenance(access.user),null);
    }
    const notice=staffMaintenance(staff.user)!;
    assert.equal(notice.message,defaultPlatformMaintenanceConfig.staff.message);
    assert.equal(notice.actor,staff.user.id);
    assert.ok(notice.enabledAt);
    assert.ok(!('enabledBy' in notice));
    assert.equal(maintenanceSecondsRemaining(notice.enabledAt,Date.parse(notice.enabledAt!)+maintenanceEstimateMs),0);
    assert.equal(staffMaintenance(preview.user)?.enabled,true);
    for(const access of [staff,preview])assert.throws(()=>assertStaffAvailable(access.user),{status:503});
    for(const access of [staff,preview,admin,guest])assert.throws(()=>maintenanceDesk(access),{status:403});
    if(scope==='payments'||scope==='off')assert.throws(()=>submitMaintenanceEnquiry(guest,enquiry()),{status:409});
  }
  change('full',false,false);
  assertStaffAvailable(staff.user);assertStaffAvailable(preview.user);
  assert.throws(()=>submitMaintenanceEnquiry(guest,enquiry()),{status:409});
});
test('both venues accept captive enquiries exactly once, validate contact and availability and never create sales or send messages',()=>{
  const offForm=enquiry();
  change('bookings');
  assert.throws(()=>submitMaintenanceEnquiry(guest,offForm),{status:409});
  for(const extra of [{email:'other@example.com'},{preferredCity:'Other'},{mobile:'unknown'},{pax:0},{pax:501},{pax:1.5},
    {notes:'x'.repeat(2001)},{fullName:' '},{request:'invalid'}]){
    assert.throws(()=>submitMaintenanceEnquiry(guest,enquiry(extra)),{status:400});
  }
  const before=count('events');
  const input=enquiry();
  assert.throws(()=>submitMaintenanceEnquiry(revoked('check',guest),input),/revoked/);
  assert.equal(count('events'),before);
  assert.equal(count('maintenance_enquiries'),0);
  const result=submitMaintenanceEnquiry(guest,input);
  assert.match(result.reference,/^MBE-[\dA-F]{8}$/);
  assert.deepEqual(submitMaintenanceEnquiry(guest,input),result);
  assert.throws(()=>submitMaintenanceEnquiry(guest,{...input,pax:3}),{status:409});
  const other=submitMaintenanceEnquiry(guest,enquiry({preferredCity:'Johannesburg',pax:500}));
  assert.notEqual(result.reference,other.reference);
  assert.throws(()=>submitMaintenanceEnquiry(owner,enquiry()),{status:429});
  assert.equal(count('maintenance_enquiries'),2);
  assert.equal(count('events'),Number(before)+2);
  assert.deepEqual(maintenanceDesk(owner).enquiries.map(r=>r.details.preferredCity).sort(),['Cape Town','Johannesburg']);
  assert.equal(store.prepare("SELECT 1 FROM events WHERE data LIKE '%@example.invalid%'").get(),undefined);
  for(const table of ['bookings','customers','outbox','receipts','tickets'])assert.equal(count(table),0);
  for(let n=0;n<3;n++)submitMaintenanceEnquiry(guest,enquiry({email:'other'+n+'@example.invalid'}));
  assert.throws(()=>submitMaintenanceEnquiry(guest,enquiry({email:'last@example.invalid'})),{status:429});
  assert.equal(count('maintenance_enquiries'),5);
});
test('queue survives reopening, requires fresh private owner writes, has versioned status changes and immutable submitted details',()=>{
  change('off');
  const row=maintenanceDesk(owner).enquiries[0];
  const update={reference:row.reference,version:row.version,status:'contacted'};
  for(const access of [guest,staff,admin])assert.throws(()=>updateMaintenanceEnquiry(access,update),{status:403});
  assert.throws(()=>updateMaintenanceEnquiry(owner,{...update,status:'paid'}),{status:400});
  assert.throws(()=>updateMaintenanceEnquiry(revoked('checkFresh'),update),/revoked/);
  assert.deepEqual(maintenanceDesk(owner).enquiries[0],row);
  const contact=updateMaintenanceEnquiry(owner,update);
  assert.throws(()=>updateMaintenanceEnquiry(owner,update),{status:409});
  updateMaintenanceEnquiry(owner,{...contact,status:'resolved'});
  const current=maintenanceDesk(owner).enquiries[0];
  assert.equal(current.status,'resolved');
  assert.deepEqual(current.details,row.details);
  assert.equal(current.version,row.version+2);
  assert.equal(count('maintenance_enquiries'),5);
  assert.throws(()=>store.exec('DELETE FROM maintenance_enquiries'),/Immutable/);
  assert.throws(()=>store.exec("UPDATE maintenance_enquiries SET details='{}'"),/Immutable/);
  assert.equal(maintenanceDesk(owner,2).enquiries.length,0);
});

test('shared staff notice only covers operational routes and cannot mask account access or personal requests',()=>{
  function visible(href:string){
    const {pathname,searchParams}=new URL(href,'http://localhost:4270');
    return staffScreen(pathname,searchParams);
  }
  for(const path of ['/book','/book?mine=1','/book/balance','/login','/terms','/security',
    '/communications?mine=1','/communications/reviews/guest','/communications/reviews/published'])
    assert.equal(visible(path),false,path);
  for(const path of ['/bookings','/training','/audit','/calendar','/arrivals','/floor','/reports',
    '/communications','/communications?mine=1&mine=0','/communications?issues=1&mine=1',
    '/communications/reviews','/settings','/verification','/scam-reports'])
    assert.equal(visible(path),true,path);
});

test('corrupt operational settings fail closed without suppressing recovery exemptions',()=>{
  store.exec("INSERT INTO maintenance_revisions(revision,actor,changed,config) VALUES(999,'owner',CURRENT_TIMESTAMP,'{}')");
  assert.throws(()=>assertPublicAvailable('booking'),{status:503});
  assert.throws(()=>assertPublicAvailable('payment'),{status:503});
  assert.throws(()=>assertStaffAvailable(staff.user),{status:503});
  assert.equal(staffMaintenance(staff.user)?.enabled,true);
  assert.equal(staffMaintenance(staff.user)?.enabledAt,null);
  for(const access of [guest,admin,owner])assert.equal(staffMaintenance(access.user),null);
});
