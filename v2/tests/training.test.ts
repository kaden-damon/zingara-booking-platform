import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import ExcelJS from 'exceljs';
import {adminIpUndertaking} from '@/lib/adminIpUndertaking';
import {guidedTrainingModules} from '@/lib/guidedTraining';
import type {Access} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {acceptTerms,changeStaff} from '../lib/staff';
import {academy,saveTraining} from '../lib/training';
import {trainingWorkbook} from '../lib/training-workbook';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const person=(id:string):Access=>({...owner,user:{id,name:id,role:'reviewer'}});
const staff=person('learner'),trainer=person('manager'),outsider=person('other');
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES
  ('owner','Owner','owner','local','unused','paired'),('learner','River','reviewer','local','unused','paired'),
  ('manager','Morgan','reviewer','local','unused','paired'),('other','Sky','reviewer','local','unused','paired'),
  ('guest','Guest','reviewer','local','unused','paired');`);
const terms={version:adminIpUndertaking.version,accepted:true};
acceptTerms(owner,terms);
for(const [actor,role,venue] of [[trainer,'box-office-manager','cape-town'],[staff,'concierge','cape-town'],
  [outsider,'venue-manager','johannesburg']] as const){
  changeStaff(owner,{target:actor.user.id,role,venues:[venue],version:1,revision:0});
  acceptTerms(actor,terms);
}
const moduleState=(id:string)=>academy(staff,{exercise:id}).modules.find(m=>m.id===id)!;
function next(id:string,action='next'){
  const state=moduleState(id);
  const base={module:id,version:state.version,revision:state.revision,request:randomUUID(),action};
  if(action!=='next')return base;
  const step=state.step!;
  const value=step.kind==='details'?step.example:step.kind==='check'?'checked':step.kind==='text'?step.hint:
    step.kind==='action'?'continue':step.key==='payment'&&id==='corporate-booking'?'invoice-outstanding':
      step.choices.find(c=>step.hint.includes(c.label))!.value;
  return {...base,control:step.id,value};
}
const count=(name:string)=>Number(store.prepare('SELECT count(*) n FROM '+name).get()?.n);
const counts=()=>['events','bookings','shows','customers','receipts','tickets','tables','outbox','feedback','training_records']
  .map(name=>count(name));
test('role-specific Quick Start and independent versioned training never use operational tables',()=>{
  assert.throws(()=>academy(person('guest')),{status:403});
  assert.equal(academy(staff).manager,false);
  assert.deepEqual(academy(staff).sections,['tickets','help']);
  assert.equal(academy(trainer).manager,true);
  assert.equal(academy(trainer).sections.includes('floor'),false);
  assert.equal(academy(outsider).sections.includes('floor'),true);
  const before=counts();
  saveTraining(staff,next('welcome','skip'));
  assert.equal(moduleState('welcome').skipped,true);
  saveTraining(staff,next('welcome','restart'));
  for(let n=0;n<3;n++)saveTraining(staff,next('welcome'));
  assert.equal(moduleState('welcome').earned,1);
  for(const lesson of guidedTrainingModules){
    const {id}=lesson;
    const first=next(id);
    assert.throws(()=>saveTraining(staff,{...first,version:'old'}),{status:409});
    assert.throws(()=>saveTraining(staff,{...first,subject:'other'}),{status:400});
    assert.throws(()=>saveTraining(staff,{...first,control:'training-booking-confirm'}),{status:409});
    assert.throws(()=>saveTraining(staff,{...first,value:'incorrect'}),{status:400});
    assert.equal(saveTraining(staff,first).replay,false);
    assert.equal(saveTraining(staff,first).replay,true);
    assert.throws(()=>saveTraining(staff,{...first,request:randomUUID()}),{status:409});
    assert.throws(()=>saveTraining(trainer,first),{status:409});
    saveTraining(staff,next(id,'back'));
    assert.equal(moduleState(id).cursor,0);
    for(let cursor=0;cursor<lesson.steps.length;cursor++){
      const state=moduleState(id);
      assert.equal(state.cursor,cursor);
      assert.equal(state.step!.id,lesson.steps[cursor].controlId);
      const input=next(id);
      if(state.step!.kind!=='action'){
        assert.throws(()=>saveTraining(staff,{...input,value:'incorrect'}),{status:400});
        assert.equal(moduleState(id).cursor,cursor);
      }
      saveTraining(staff,input);
    }
    assert.equal(moduleState(id).completed,true);
    saveTraining(staff,next(id,'restart'));
    assert.equal(moduleState(id).earned,1);
    assert.equal(moduleState(id).completed,false);
    assert.equal(academy(trainer).modules.find(m=>m.id===id)?.earned,0);
  }
  assert.deepEqual(counts(),before);
  assert.equal(store.prepare("SELECT count(*) n FROM training_progress WHERE answers LIKE '%@%'").get()?.n,0);
  assert.throws(()=>store.exec('DELETE FROM training_progress'),/immutable/);
});
test('all release payment choices validate the same isolated quote before terms, including complimentary zero',()=>{
  const before=counts();
  for(const id of ['standard-booking','corporate-booking']){
    const corporate=id==='corporate-booking';
    const methods=corporate?['invoice-outstanding','invoice-paid','deposit','full','complimentary']:['deposit','full'];
    for(const method of methods){
      saveTraining(staff,next(id,'restart'));
      for(let i=0;i<12;i++){
        const step=moduleState(id).step!;
        if(step.key==='terms'){
          assert.match(step.context,/Total .*Outstanding /);
          const summary=step.context.split(' · ');
          const total=summary.at(-3)!.replace(/\D/g,'');
          const amount=summary.at(-2)!.replace(/\D/g,'');
          const outstanding=summary.at(-1)!.replace(/\D/g,'');
          assert.equal(Number(total),Number(amount)+Number(outstanding));
          if(method==='complimentary')assert.equal(Number(total),0);
          else assert.ok(Number(total)>0);
          if(method==='invoice-outstanding')assert.equal(Number(amount),0);
          if(method==='deposit')assert.ok(Number(amount)>0&&Number(outstanding)>0);
          if(method==='full'||method==='invoice-paid')assert.equal(Number(outstanding),0);
          break;
        }
        const input=next(id);
        if(step.key==='rate'&&method==='complimentary')saveTraining(staff,{...input,value:'complimentary'});
        else if(step.key==='payment'&&method!=='complimentary')saveTraining(staff,{...input,value:method});
        else saveTraining(staff,input);
      }
      assert.equal(moduleState(id).step!.key,'terms');
    }
  }
  assert.deepEqual(counts(),before);
});

function training(title:string){
  return {action:'record',request:randomUUID(),staffId:'learner',venue:'cape-town',title,minutes:45,date:'2026-03-01',start:'10:15',
    description:'Fictional booking review',competencies:['Booking terms','Loyalty'],demonstrated:true};
}
const reply=(id:string,choice='understood')=>({action:'acknowledge',request:randomUUID(),id,choice});
const read=(id:string)=>academy(staff).entries.find(r=>r.id===id)!;
test('training manager, active venue and actual trainee are revalidated with no self-verification or fabricated evidence',()=>{
  const body=training('Confirmation');
  assert.throws(()=>saveTraining(staff,body),{status:403});
  assert.throws(()=>saveTraining(outsider,body),{status:403});
  assert.throws(()=>saveTraining(trainer,{...body,staffId:'manager'}),{status:403});
  assert.throws(()=>saveTraining(owner,{...body,venue:'johannesburg'}),{status:403});
  assert.throws(()=>saveTraining(trainer,{...body,status:'proficiency_verified'}),{status:400});
  assert.throws(()=>saveTraining(trainer,{...body,date:'2026-02-30'}),{status:400});
  assert.throws(()=>saveTraining(trainer,{...body,minutes:1441}),{status:400});
  let checks=0;
  assert.throws(()=>saveTraining({...trainer,checkFresh(){if(++checks===2)throw Error('revoked');}},body),/revoked/);
  assert.equal(count('training_records'),0);
  const {id}=saveTraining(trainer,body);
  assert.equal(saveTraining(trainer,body).replay,true);
  assert.equal(read(id).status,'awaiting_confirmation');
  assert.equal(academy(outsider).count,0);
  assert.throws(()=>saveTraining(trainer,{...body,request:randomUUID()}),{status:409});
  assert.throws(()=>saveTraining(trainer,reply(id)),{status:403});
  assert.throws(()=>saveTraining(owner,reply(id)),{status:403});
  assert.equal(read(id).acknowledged,null);
  const command=reply(id);
  assert.equal(saveTraining(staff,command).replay,false);
  assert.equal(saveTraining(staff,command).replay,true);
  assert.equal(read(id).status,'proficiency_verified');
  assert.throws(()=>saveTraining(staff,reply(id,'further_training')),{status:409});
  assert.equal(count('training_acknowledgements'),1);
  assert.equal(count('outbox'),0);
});

test('corrections retain history and cannot replace confirmation or train someone else',()=>{
  const original=academy(staff).entries[0];
  const correction={...training('Advanced confirmation'),previous:original.id,reason:'Revised competency',demonstrated:false};
  assert.throws(()=>saveTraining(owner,{...correction,staffId:'manager'}),{status:409});
  assert.throws(()=>saveTraining(trainer,{...correction,reason:''}),{status:400});
  const {id}=saveTraining(trainer,correction);
  assert.equal(read(id).previous,original.ref);
  assert.equal(read(original.id).correction,read(id).ref);
  assert.equal(read(original.id).status,'proficiency_verified');
  assert.throws(()=>saveTraining(trainer,{...correction,request:randomUUID()}),{status:409});
  saveTraining(staff,reply(id));
  assert.equal(read(id).status,'confirmed_understanding');
  const support=saveTraining(trainer,training('Advanced support'));
  saveTraining(staff,reply(support.id,'further_training'));
  assert.equal(read(support.id).status,'further_training_required');
  assert.equal(academy(trainer,{status:'further_training_required',search:'River'}).count,1);
  assert.throws(()=>store.exec("UPDATE training_records SET title='Changed'"),/immutable/);
  assert.throws(()=>store.exec('DELETE FROM training_acknowledgements'),/immutable/);
});

test('bounded pages, scoped role exports, numeric cells and revocation after workbook generation',async()=>{
  for(let i=0;i<11;i++)saveTraining(trainer,training('=1+2 review '+i));
  assert.equal(academy(trainer).entries.length,10);
  assert.equal(academy(trainer,{page:'2'}).entries.length,4);
  await assert.rejects(trainingWorkbook(staff,{}),{status:403});
  const report=await trainingWorkbook(trainer,{search:'=1+2'});
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(report.bytes.buffer);
  const sheet=book.getWorksheet('Training Register')!;
  assert.equal(sheet.rowCount,12);
  assert.equal(sheet.getCell('C2').value,'=1+2 review 10');
  assert.equal(sheet.getCell('C2').formula,undefined);
  assert.equal(sheet.getCell('F2').value,45);
  assert.equal(sheet.getCell('B2').value,'');
  const outside=await trainingWorkbook(outsider,{});
  const blank=new ExcelJS.Workbook();
  await blank.xlsx.load(outside.bytes.buffer);
  assert.equal(blank.getWorksheet('Training Register')!.rowCount,1);
  let checks=0;
  await assert.rejects(trainingWorkbook({...trainer,checkFresh(){if(++checks>2)throw Error('access lost');}},{}),/access lost/);
  changeStaff(owner,{target:'manager',version:1,revision:1,role:'concierge',venues:['cape-town']});
  await assert.rejects(trainingWorkbook(trainer,{}),{status:403});
  assert.equal(academy(trainer).count,0);
});
