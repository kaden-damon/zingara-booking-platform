import {verifyStaffSale} from './staff-sale-proof';
import {assertStaff,staffVenues} from './staff';
import {expectInput,type Access} from './access';
import {db,audit,atomic} from './db';
import {venues,type Venue} from './common';
import {digest,readReconciliationCsv,type SourceRow} from './reconciliation-csv';

function storage(){
  const store=db();
  store.exec(`CREATE TABLE IF NOT EXISTS reconciliation_files(
    id INTEGER PRIMARY KEY,venue TEXT NOT NULL CHECK(venue IN ('cape-town','johannesburg')),
    checksum TEXT NOT NULL,actor TEXT NOT NULL,records INTEGER NOT NULL,ignored INTEGER NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(venue,checksum)
  );
  CREATE TABLE IF NOT EXISTS reconciliation_rows(
    id INTEGER PRIMARY KEY,file INTEGER NOT NULL REFERENCES reconciliation_files,
    ordinal INTEGER NOT NULL,ref TEXT NOT NULL,provider TEXT NOT NULL,event TEXT NOT NULL,
    event_at TEXT NOT NULL,gross INTEGER NOT NULL,processing INTEGER NOT NULL,net INTEGER NOT NULL,
    result TEXT NOT NULL,receipt INTEGER REFERENCES receipts,applied INTEGER,fee INTEGER,
    candidates INTEGER NOT NULL,fingerprint TEXT NOT NULL,UNIQUE(file,ordinal),
    CHECK(gross+processing=net),CHECK(event IN ('payment','reversal'))
  );
  CREATE INDEX IF NOT EXISTS reconciliation_event ON reconciliation_rows(provider,event,id);
  CREATE TABLE IF NOT EXISTS reconciliation_reviews(
    id INTEGER PRIMARY KEY,row_id INTEGER NOT NULL REFERENCES reconciliation_rows,
    actor TEXT NOT NULL,request TEXT NOT NULL UNIQUE,decision TEXT NOT NULL CHECK(decision IN ('investigate','reviewed')),
    note TEXT NOT NULL,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS reconciliation_history ON reconciliation_reviews(row_id,id);`);
  for(const table of ['reconciliation_files','reconciliation_rows','reconciliation_reviews']){
    for(const action of ['UPDATE','DELETE']){
      store.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_${action} BEFORE ${action} ON ${table}
        BEGIN SELECT RAISE(ABORT,'Immutable reconciliation evidence'); END;`);
    }
  }
  return store;
}

const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
function scope(access:Access,value:unknown):Venue{
  access.checkFresh();
  expectInput(typeof value==='string'&&Object.hasOwn(venues,value),'Select a venue.');
  assertStaff(access.user,'bookings:reconcile',value);
  return value as Venue;
}
function sources(venue:Venue,refs:string[]|null){
  const decisions=exists('checkout_decisions');
  const manual=exists('eft_evidence');
  const links=exists('balance_actions')&&exists('balance_transactions');
  const reference=refs?' AND b.ref IN (SELECT value FROM json_each(?))':'';
  const rows=db().prepare(`SELECT b.id booking,b.source,b.ref,b.status state,b.archived,r.id,r.status,r.amount,r.fee,
      ${decisions?'d.transaction_id,d.gross,d.outcome,d.decided':'NULL transaction_id,NULL gross,NULL outcome,NULL decided'},
      ${links?'x.id settlement,a.gross link_gross,a.at paid_at':'NULL settlement,NULL link_gross,NULL paid_at'},
      e.id original,json_extract(e.data,'$.paid') saved_amount,json_extract(e.data,'$.fee') saved_fee
    FROM bookings b JOIN shows s ON s.id=b.show_id
    ${decisions?'LEFT JOIN checkout_decisions d ON d.booking_id=b.id':''}
    LEFT JOIN receipts r ON r.booking_id=b.id
      ${manual?'AND NOT EXISTS(SELECT 1 FROM eft_evidence m WHERE m.receipt=r.id)':''}
    ${links?"LEFT JOIN balance_actions a ON a.receipt=r.id AND a.action='pay' LEFT JOIN balance_transactions x ON x.receipt=a.receipt":""}
    LEFT JOIN events e ON e.target=b.ref AND e.action=${links?"CASE WHEN a.link IS NULL THEN 'booking.created' ELSE 'booking.settled' END":"'booking.created'"} AND json_extract(e.data,'$.receipt')=r.id
    WHERE s.venue=? AND b.imported=0 AND (
      (b.source='online' AND json_extract(b.details,'$.bookingOrigin')='customer_public') OR
      (b.source='admin' AND b.payment IN ('deposit_paid','fully_paid') AND json_extract(b.details,'$.bookingOrigin')='admin_staff'))
    ${reference} ORDER BY b.id DESC,r.id ${refs?'':'LIMIT 50'}`)
    .all(venue,...(refs?[JSON.stringify(refs)]:[]));
  return rows.map(row=>{
    if(row.source==='admin')verifyStaffSale(Number(row.booking),true);
    // Use the separate transaction identity. Never export a link or guest request key.
    const r=row.link_gross!==null?{...row,transaction_id:row.settlement,gross:row.link_gross,decided:row.paid_at,outcome:'approved'}:row;
    return ({
    ref:String(r.ref),receipt:r.id===null?null:Number(r.id),amount:r.amount===null?null:Number(r.amount),
    fee:r.fee===null?null:Number(r.fee),state:String(r.status),closed:!!r.archived||['cancelled','refunded'].includes(String(r.state)),
    pendingGross:r.gross===null?null:Number(r.gross),decided:Number(r.decided),
    identity:r.original&&r.transaction_id&&r.outcome==='approved'?digest(String(r.transaction_id)):null,
    consistent:r.saved_amount===r.amount&&r.saved_fee===r.fee&&r.gross===Number(r.amount)+Number(r.fee),
    // Only a local, system-generated transaction identifier can be exported in a sample.
    sample:!refs&&r.original&&r.outcome==='approved'&&/^[a-f0-9-]{36}$/.test(String(r.transaction_id))?String(r.transaction_id):null,
  })});
}
type Candidate=ReturnType<typeof sources>[number];

function match(row:SourceRow,group:Candidate[]){
  const gross=Math.abs(row.gross);
  const exact=group.filter(r=>r.identity===row.provider);
  const possible=group.filter(r=>r.receipt&&r.fee!==null&&r.amount!==null&&r.amount+r.fee===gross);
  const candidates=exact.length||possible.length;
  const receipt=exact.length===1?exact[0]:undefined;
  // No account movement is authorised here, even if all the amounts agree.
  function classify(){
    if(!group.length)return 'unmatched';
    if(exact.length>1||(!receipt&&possible.length>1))return 'ambiguous';
    if(row.event==='reversal')return receipt?'provider-reversal':'unmatched-reversal';
    if(receipt){
      if(!receipt.consistent||receipt.pendingGross!==gross)return 'amount-mismatch';
      if(receipt.closed||!['fully_paid','deposit_paid'].includes(receipt.state))return 'closed';
      return 'matched';
    }
    if(possible.length)return 'identity-required';
    if(group.some(r=>r.pendingGross===gross&&!r.receipt))return group[0].closed?'late-payment':'missing-receipt';
    return group.some(r=>r.receipt)?'amount-mismatch':'unmatched';
  }
  return {result:classify(),receipt:receipt?.receipt??null,applied:receipt?.amount??null,fee:receipt?.fee??null,candidates};
}

export async function importHistory(access:Access,input:Record<string,unknown>){
  const venue=scope(access,input.venue);
  expectInput(input.fictional===true,'Confirm this file contains fictional transactions only.');
  const {checksum,ignored,transactions}=await readReconciliationCsv(input.csv);
  return atomic(()=>{
    scope(access,venue);
    const store=storage();
    const prior=store.prepare('SELECT id FROM reconciliation_files WHERE venue=? AND checksum=?').get(venue,checksum);
    if(prior)return {id:Number(prior.id),replay:true};
    const file=Number(store.prepare(`INSERT INTO reconciliation_files(venue,checksum,actor,records,ignored)
      VALUES(?,?,?,?,?)`).run(venue,checksum,access.user.id,transactions.length,ignored).lastInsertRowid);
    const groups=new Map<string,Candidate[]>();
    for(const payment of sources(venue,[...new Set(transactions.map(t=>t.ref))])){
      const group=groups.get(payment.ref)??[];
      group.push(payment);groups.set(payment.ref,group);
    }
    const seen=store.prepare(`SELECT r.fingerprint FROM reconciliation_rows r JOIN reconciliation_files f ON f.id=r.file
      WHERE r.provider=? AND r.event=? AND f.venue=? ORDER BY r.id LIMIT 1`);
    const insert=store.prepare(`INSERT INTO reconciliation_rows(file,ordinal,ref,provider,event,event_at,gross,
      processing,net,result,receipt,applied,fee,candidates,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    let matched=0;
    for(const [i,t] of transactions.entries()){
      const fingerprint=digest(JSON.stringify(t));
      const previous=seen.get(t.provider,t.event,venue);
      const evidence=match(t,groups.get(t.ref)??[]);
      const result=previous?previous.fingerprint===fingerprint?'duplicate':'conflict':evidence.result;
      if(result==='matched')matched++;
      insert.run(file,i+1,t.ref,t.provider,t.event,t.date,t.gross,t.processing,t.net,result,
        evidence.receipt,evidence.applied,evidence.fee,evidence.candidates,fingerprint);
    }
    audit(access.user.id,'reconciliation.imported',String(file),{atVenue:venue,rows:transactions.length,matched,ignored});
    return {id:file,replay:false};
  },access.checkFresh);
}

export function reviewHistory(access:Access,input:Record<string,unknown>){
  const {row,decision,revision,request}=input;
  const note=typeof input.note==='string'?input.note.trim():'';
  const venue=scope(access,input.venue);
  expectInput(typeof row==='number'&&Number.isSafeInteger(row)&&typeof revision==='number'&&Number.isSafeInteger(revision)&&
    typeof request==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request)&&
    (decision==='investigate'||decision==='reviewed')&&note.length>=3&&note.length<=500&&!/\p{Cc}/u.test(note),
    'Choose a finding and write a review note of 3 to 500 characters.');
  return atomic(()=>{
    scope(access,venue);
    const store=storage();
    const source=store.prepare(`SELECT r.file,coalesce((SELECT max(id) FROM reconciliation_reviews
      WHERE row_id=r.id),0) revision FROM reconciliation_rows r JOIN reconciliation_files f ON f.id=r.file
      WHERE r.id=? AND f.venue=?`).get(row,venue);
    expectInput(source,'This source row is unavailable.',404);
    const previous=store.prepare('SELECT * FROM reconciliation_reviews WHERE request=?').get(request);
    if(previous){
      expectInput(previous.row_id===row&&previous.actor===access.user.id&&previous.decision===decision&&previous.note===note,
        'This review request was already used.',409);
      return {id:Number(source.file),replay:true};
    }
    expectInput(revision===source.revision,'Another review has been saved. Refresh before adding a finding.',409);
    store.prepare('INSERT INTO reconciliation_reviews(row_id,actor,request,decision,note) VALUES(?,?,?,?,?)')
      .run(row,access.user.id,request,decision,note);
    audit(access.user.id,'reconciliation.reviewed',String(source.file),{atVenue:venue,row,decision});
    return {id:Number(source.file),replay:false};
  },access.checkFresh);
}

export function reconciliationDesk(access:Access,input:{venue?:string;id?:string}){
  const allowed=staffVenues(access.user,'bookings:reconcile') as Venue[];
  const venue=scope(access,input.venue??allowed[0]);
  expectInput(input.id===undefined||/^[1-9]\d{0,12}$/.test(input.id),'Select a reconciliation file.');
  const store=db();
  const files=exists('reconciliation_files')?store.prepare(`SELECT id,created,records,ignored,actor,
    substr(checksum,1,12) digest FROM reconciliation_files WHERE venue=? ORDER BY id DESC`).all(venue)
    .map(r=>({id:Number(r.id),created:String(r.created),records:Number(r.records),ignored:Number(r.ignored),
      actor:String(r.actor),digest:String(r.digest)})):[];
  const selected=input.id?files.find(f=>f.id===Number(input.id)):files[0];
  expectInput(!input.id||selected,'Reconciliation history unavailable.',404);
  const results=selected?store.prepare(`SELECT id,ordinal,ref,event,event_at,gross,processing,net,result,
    receipt,applied,fee,candidates FROM reconciliation_rows WHERE file=? ORDER BY ordinal`).all(selected.id):[];
  const history=selected?store.prepare(`SELECT h.id,h.row_id,h.actor,h.created,h.decision,h.note FROM reconciliation_reviews h
    JOIN reconciliation_rows r ON r.id=h.row_id WHERE r.file=? ORDER BY h.id DESC`).all(selected.id):[];
  const reviews=new Map<number,{id:number;actor:string;created:string;decision:string;note:string}[]>();
  for(const h of history){
    const entries=reviews.get(Number(h.row_id))??[];
    entries.push({id:Number(h.id),actor:String(h.actor),created:String(h.created),decision:String(h.decision),note:String(h.note)});
    reviews.set(Number(h.row_id),entries);
  }
  const rows=results.map(r=>({id:Number(r.id),ordinal:Number(r.ordinal),ref:String(r.ref),event:String(r.event),
    date:String(r.event_at),gross:Number(r.gross),processing:Number(r.processing),net:Number(r.net),result:String(r.result),
    receipt:r.receipt===null?null:Number(r.receipt),applied:r.applied===null?null:Number(r.applied),fee:r.fee===null?null:Number(r.fee),
    candidates:Number(r.candidates),reviews:reviews.get(Number(r.id))??[]}));
  access.checkFresh();
  return {allowed,venue,files,selected,rows};
}

export function sampleHistory(access:Access,value:unknown){
  const venue=scope(access,value);
  const rows=['Date,Type,Gross,Fee,Net,M Payment ID,PF Payment ID,Currency'];
  for(const r of sources(venue,null)){
    if(!r.sample||!r.consistent||r.closed||!r.amount||r.fee===null||!/^ZNG-[A-Z0-9]{6}$/.test(r.ref))continue;
    const at=new Date(r.decided+7200000).toISOString().slice(0,19).replace('T',' ');
    const gross=((r.amount+r.fee)/100).toFixed(2);
    rows.push([at,'Funds Received',gross,'0.00',gross,r.ref,r.sample,'ZAR'].join(','));
  }
  rows.push(['2026-12-26 12:00:00','Funds Received','120.00','-2.50','117.50','ZNG-QATEST','QA-UNMATCHED','ZAR'].join(','));
  access.checkFresh();
  return rows.join('\r\n');
}
export type ReconciliationDesk=ReturnType<typeof reconciliationDesk>;
