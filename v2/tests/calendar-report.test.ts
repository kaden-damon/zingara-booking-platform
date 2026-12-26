import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {configurePerformance} from '../lib/calendar-configuration';
import {generateReport,tablePlan} from '../lib/calendar-report';
import {manageFloor} from '../lib/floor-operations';
import {readFloor} from '../lib/floor-store';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(defaultVenueSettings));
const user={id:'owner',role:'owner',name:'Owner'} as const;
const access={user,check(){},checkFresh(){}};
const create=(venue:string)=>{
  const date='2099-05-01',time='18:00';
  const {show,revision}=configurePerformance(access,{action:'create',date,time,venue,status:'inactive',request:randomUUID()});
  configurePerformance(access,{action:'schedule',date,time,status:'active',show,revision,request:randomUUID()});
  return show;
};
const show=create('cape-town'),other=create('johannesburg');
function latest(){
  return store.prepare("SELECT action FROM events WHERE target='analytics-heavy-report' ORDER BY id DESC LIMIT 1").get()?.action;
}

test('shared heavy report lease survives contention, stale takeover, failure and late access revocation',async()=>{
  const scope={show};
  await assert.rejects(tablePlan({...access,user:{...user,role:'reviewer'}},show),{status:403});
  let now=0;
  const run=(fn:()=>Promise<string>)=>generateReport(access,'test',scope,()=>0,fn,()=>now);
  await run(async()=>{
    await assert.rejects(run(async()=>'ignored'),{status:409});
    return 'OK';
  });
  assert.equal(latest(),'report.finished');
  await assert.rejects(run(async()=>{throw Error('renderer failed');}),/renderer failed/);
  assert.equal(latest(),'report.failed');
  let revoked=false;
  await assert.rejects(generateReport({...access,checkFresh(){if(revoked)throw Error('revoked');}},
    'test',scope,()=>0,async()=>{revoked=true;return 'report';}),/revoked/);
  assert.equal(latest(),'report.failed');
  let unlock!:()=>void;
  const pending=run(async()=>{await new Promise<void>(r=>{unlock=r;});return 'old';});
  now=300001;
  await run(async()=>{
    unlock();
    await assert.rejects(pending,{status:409});
    await assert.rejects(run(async()=>'ignored'),{status:409});
    return 'new';
  });
  assert.equal(latest(),'report.finished');
});

test('release template reopens with formulas, original headings, isolated inventory, notes and one monetary attribution per party',async()=>{
  const plan=readFloor(user,show);
  const members=plan.units.filter(t=>['401','402'].includes(t.code)).map(t=>t.id);
  const merged=manageFloor(user,{show,revision:plan.revision,key:randomUUID(),action:'merge',members});
  const revised=manageFloor(user,{show,revision:merged.revision,key:randomUUID(),action:'temporary',
    code:'Bar 9',note:'Quiet side',zone:'golden-circle',capacity:5,disabled:false,price:122.95});
  assert.equal(revised.units.length,76);
  store.exec(`INSERT INTO customers(id,name) VALUES(1,'Morgan'),(2,'=1+2'),(3,'Other');
    INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,details) VALUES
    (1,'ZNG-ABC123',1,1,'online',6,'confirmed','deposit_paid','golden-circle',600000,200000,400000,'{"bookingOrigin":"customer_public","attendingGuestName":"Kit","requests":"Window"}'),
    (2,'ZNG-ABC124',1,2,'online',3,'confirmed','fully_paid','golden-circle',300000,300000,0,'{}'),
    (3,'ZNG-ABC125',1,3,'online',2,'confirmed','fully_paid','golden-circle',300000,300000,0,'{}'),
    (4,'ZNG-ABC126',1,3,'online',8,'confirmed','fully_paid','middle-ring',400000,400000,0,'{}');
    UPDATE tables SET booking_id=1,status='booked' WHERE show_id=1 AND code='401+402';
    UPDATE tables SET booking_id=2,status='booked' WHERE show_id=1 AND code='Bar 9';
    UPDATE tables SET booking_id=4,status='booked' WHERE show_id=1 AND code IN ('202','203');
    INSERT INTO receipts(booking_id,amount,fee,status) VALUES(1,200000,1000,'deposit_paid'),(2,300000,0,'fully_paid');`);
  for(const id of [show,other]){
    const {name,bytes}=await tablePlan(access,id);
    assert.ok(name.endsWith('.xlsx'));
    const workbook=new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(bytes));
    const sheet=workbook.getWorksheet('Table Plan')!;
    assert.ok(workbook.getWorksheet('Notes'));
    assert.equal(sheet.columnCount,29);
    assert.ok(sheet.getColumn(28).hidden&&sheet.getColumn(29).hidden);
    const rows=Array.from({length:sheet.rowCount},(_,i)=>sheet.getRow(i+1));
    assert.equal(rows.some(row=>row.getCell(11).value==='PAYMENT SUMMARY'&&row.getCell(12).value==='PAYMENT BREAKDOWN'),true);
    assert.ok(rows.some(r=>r.getCell(28).formula?.startsWith('SUM(AB4:AB')));
    if(id===other){
      assert.equal(rows.some(r=>r.getCell(8).value==='ZNG-ABC123'),false);
      continue;
    }
    const bookings=rows.filter(r=>String(r.getCell(8).value).startsWith('ZNG-'));
    assert.equal(bookings.length,4);
    const primary=bookings.find(r=>r.getCell(8).value==='ZNG-ABC123')!;
    assert.equal(primary.getCell(6).value,'Kit (Booked by Morgan)');
    assert.equal(primary.getCell(10).value,'Merged table 401+402\nWindow');
    assert.equal(primary.getCell(18).value,4000);
    assert.equal([14,15,16,17].reduce((n,i)=>n+Number(primary.getCell(i).value??0),0),0);
    assert.equal(Number(primary.getCell(28).value)+Number(primary.getCell(29).value),2000);
    const extra=bookings.find(r=>r.getCell(8).value==='ZNG-ABC124')!;
    assert.equal(extra.getCell(6).formula,undefined);
    assert.match(String(extra.getCell(10).value),/Quiet side/);
    assert.equal(bookings.filter(r=>r.getCell(8).value==='ZNG-ABC126').length,1);
  }
  assert.equal(latest(),'report.finished');
});
