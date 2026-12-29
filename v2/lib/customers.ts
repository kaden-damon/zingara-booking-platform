import {createHash} from 'node:crypto';
import {normalizeCompanyMatchKey,normalizeCompanyReviewKey,validateCompanyInput,validateSouthAfricanVatNumber} from '@/lib/companyMaster';
import {normalizePhoneForComparison} from '@/lib/phone';
import {findBookingCustomer} from '@/lib/bookingCustomerIdentity';
import {expectInput,type Access} from './access';
import {atomic,audit,db} from './db';
import {canStaff,staffVenues} from './staff';
import {mergePreview,mergeNativeProfiles} from './customer-duplicates';
import {bookingGuestSql,bookingNameSql} from './register-edits';
import {companyFields,personFields,type CompanyValues,type PersonValues,type DirectoryTab} from './customer-fields';
import {type Actor,type Venue} from './common';

export function installCustomers(){
  db().exec(`CREATE TABLE IF NOT EXISTS customer_companies(
    id INTEGER PRIMARY KEY,venue TEXT NOT NULL CHECK(venue IN('cape-town','johannesburg')),
    data TEXT NOT NULL CHECK(json_valid(data)),revision INTEGER NOT NULL,archived INTEGER NOT NULL CHECK(archived IN(0,1)),
    name_key TEXT NOT NULL,vat TEXT,registration TEXT,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS customer_company_vat ON customer_companies(vat) WHERE vat IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS customer_company_reg ON customer_companies(registration) WHERE registration IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS customer_company_name ON customer_companies(name_key);
  CREATE TABLE IF NOT EXISTS customer_profiles(
    customer INTEGER PRIMARY KEY REFERENCES customers,venue TEXT CHECK(venue IN('cape-town','johannesburg')),
    data TEXT NOT NULL CHECK(json_valid(data)),revision INTEGER NOT NULL,archived INTEGER NOT NULL CHECK(archived IN(0,1)),
    created TEXT
  );
  CREATE TABLE IF NOT EXISTS customer_links(
    customer INTEGER NOT NULL REFERENCES customers,company INTEGER NOT NULL REFERENCES customer_companies,
    active INTEGER NOT NULL CHECK(active IN(0,1)),PRIMARY KEY(customer,company)
  );
  CREATE INDEX IF NOT EXISTS customer_company ON customer_links(company,active,customer);
  CREATE TABLE IF NOT EXISTS booking_customer_changes(
    event_id INTEGER PRIMARY KEY REFERENCES events(id),booking_id INTEGER NOT NULL REFERENCES bookings(id),
    previous INTEGER NOT NULL REFERENCES customers(id),current INTEGER NOT NULL REFERENCES customers(id),
    before_name TEXT NOT NULL,after_name TEXT NOT NULL,reason TEXT NOT NULL,request TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL,CHECK(previous<>current)
  );
  CREATE INDEX IF NOT EXISTS booking_customer_history ON booking_customer_changes(booking_id,event_id);
  CREATE INDEX IF NOT EXISTS booking_customer_current ON booking_customer_changes(current,booking_id);
  CREATE TRIGGER IF NOT EXISTS booking_customer_fixed BEFORE UPDATE ON booking_customer_changes
    BEGIN SELECT RAISE(ABORT,'Customer link history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS booking_customer_keep BEFORE DELETE ON booking_customer_changes
    BEGIN SELECT RAISE(ABORT,'Customer link history is retained'); END;
  CREATE VIEW IF NOT EXISTS crm_booking_owner AS
    SELECT id booking_id,customer_id FROM bookings b
    WHERE NOT EXISTS(SELECT 1 FROM booking_customer_changes x WHERE x.booking_id=b.id)
    UNION ALL
    SELECT booking_id,current FROM booking_customer_changes x WHERE event_id=(
      SELECT max(event_id) FROM booking_customer_changes z WHERE z.booking_id=x.booking_id);
  CREATE TABLE IF NOT EXISTS customer_actions(
    id INTEGER PRIMARY KEY,request TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,subject TEXT NOT NULL,
    entity INTEGER NOT NULL,revision INTEGER NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,
    changes TEXT NOT NULL CHECK(json_valid(changes)),created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(subject,entity,revision)
  );
  CREATE TRIGGER IF NOT EXISTS customer_action_fixed BEFORE UPDATE ON customer_actions
    BEGIN SELECT RAISE(ABORT,'Customer history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS customer_action_keep BEFORE DELETE ON customer_actions
    BEGIN SELECT RAISE(ABORT,'Customer history is retained'); END;`);
}
export function customerScope(user:Actor){
  const scope=[...new Set([...staffVenues(user,'bookings:manage'),...staffVenues(user,'crm:read')])];
  expectInput(scope.length,'Customer access required.',403);
  return scope;
}
export function customerPermissions(user:Actor){
  const scope=customerScope(user);
  return {scope,manage:canStaff(user,'bookings:manage'),crm:canStaff(user,'crm:read'),owner:user.role==='owner'};
}
export type Customer=PersonValues&{id:number;revision:number;archived:number;created:string|null;location:Venue|null;
  importedCompany:number|null;companies:string;visits:number;restricted:number};
export type Company=CompanyValues&{id:number;revision:number;archived:number;location:Venue;contacts:number};
export type DirectoryFilter={search?:string;venue?:string;archived?:string;page?:string};
type Input=Record<string,unknown>;
const allowed='(SELECT value FROM json_each(?1))';
// The venue restriction is part of both the directory projection and direct detail lookups.
// A profile edit stays separate from booking-specific purchaser and attending guest snapshots.
function personSource(){
  const fields=Object.keys(personFields).map(key=>{
    const fallback=key==='name'?'c.name':key==='email'||key==='mobile'
      ?`(SELECT json_extract(b.details,'$.customer.${key==='mobile'?'phone':'email'}') FROM bookings b JOIN shows s ON s.id=b.show_id
        WHERE b.customer_id=c.id AND b.imported=0 AND s.venue IN ${allowed} ORDER BY b.id LIMIT 1)`:"''";
    return `coalesce(json_extract(p.data,'$.${key}'),${fallback},'') ${key}`;
  }).join(',');
  const original=` FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.customer_id=c.id AND s.venue `;
  const related=` FROM crm_booking_owner l JOIN bookings b ON b.id=l.booking_id JOIN shows s ON s.id=b.show_id WHERE l.customer_id=c.id AND s.venue `;
  return `SELECT c.id,p.venue location,c.company importedCompany,coalesce(p.revision,0) revision,
    coalesce(p.archived,0) archived,p.created,${fields},
    (SELECT count(*)${related} IN ${allowed}) visits,
    (EXISTS(SELECT 1 ${related} NOT IN ${allowed}) OR EXISTS(SELECT 1 ${original} NOT IN ${allowed})) restricted,
    coalesce((SELECT group_concat(json_extract(cc.data,'$.legalName'),'; ') FROM customer_links l JOIN customer_companies cc ON cc.id=l.company
      WHERE l.customer=c.id AND l.active=1 AND cc.archived=0 AND cc.venue IN ${allowed}),'') companies
    FROM customers c LEFT JOIN customer_profiles p ON p.customer=c.id
    WHERE json_extract(p.data,'$.mergedInto') IS NULL AND (p.venue IN ${allowed} OR (p.venue IS NULL AND (json_array_length(?1)=2 OR EXISTS(SELECT 1 ${related} IN ${allowed})
      OR EXISTS(SELECT 1 ${original} IN ${allowed}))))`;
}
const companySource=`SELECT c.id,c.venue location,c.revision,c.archived,
  (SELECT count(*) FROM customer_links l LEFT JOIN customer_profiles p ON p.customer=l.customer
    WHERE l.company=c.id AND l.active=1 AND coalesce(p.archived,0)=0) contacts,
  ${Object.keys(companyFields).map(key=>`coalesce(json_extract(c.data,'$.${key}'),'') ${key}`).join(',')}
  FROM customer_companies c WHERE c.venue IN ${allowed}`;
function scoped(user:Actor,filter:DirectoryFilter){
  const scope=customerScope(user);
  expectInput(!filter.venue||filter.venue==='all'||scope.includes(filter.venue),'Venue unavailable.',403);
  return filter.venue&&filter.venue!=='all'?[filter.venue]:scope;
}
function select(user:Actor,tab:DirectoryTab,filter:DirectoryFilter){
  const scope=scoped(user,filter);
  installCustomers();
  const people=tab==='customers';
  const source=people?personSource():companySource;
  const where:string[]=[],params:Record<string,string|number>={'1':JSON.stringify(scope)};
  if(filter.archived!=='all'){where.push('archived=$archived');params.archived=Number(filter.archived==='archived')}
  if(filter.search?.trim()){
    const fields=people?['name','email','mobile','companies','jobTitle']:['legalName','tradingName','billingEmail','phone','registrationNumber','vatNumber'];
    where.push("instr(lower("+fields.join("||' '||") +"),lower($term))>0");
    params.term=filter.search.trim().slice(0,200);
  }
  const sql=' FROM ('+source+')'+(where.length?' WHERE '+where.join(' AND '):'');
  return {sql,params,order:people?'name':'legalName'};
}
export function customerDirectory(user:Actor,tab:DirectoryTab,filter:DirectoryFilter,size:10|25=10){
  const {sql,params,order}=select(user,tab,filter);
  const total=Number(db().prepare('SELECT count(*) n'+sql).get(params)?.n);
  const pages=Math.max(1,Math.ceil(total/size)),page=Math.max(1,Math.min(pages,Math.trunc(Number(filter.page)||1)));
  const rows=db().prepare('SELECT *'+sql+' ORDER BY '+order+' COLLATE NOCASE,id LIMIT $size OFFSET $skip').all({...params,size,skip:(page-1)*size});
  return {total,pages,page,customers:tab==='customers'?rows as unknown as Customer[]:[],companies:tab==='companies'?rows as unknown as Company[]:[]};
}
export function exportCustomers(user:Actor,filter:DirectoryFilter){
  const {sql,params}=select(user,'customers',filter);
  const total=Number(db().prepare('SELECT count(*) n'+sql).get(params)?.n);
  expectInput(total<=20000,'More than 20,000 customers match. Narrow the customer filters.',413);
  const statement=db().prepare('SELECT *'+sql+' ORDER BY id LIMIT 500 OFFSET $skip');
  const rows:Customer[]=[];
  for(let skip=0;skip<total;skip+=500){
    const batch=statement.all({...params,skip}) as unknown as Customer[];
    expectInput(batch.length===Math.min(500,total-skip),'The customer export batch is incomplete. Please retry.',409);
    rows.push(...batch);
  }
  return rows;
}
function fetchRow<T>(scope:string[],source:string,id:number){
  const row=db().prepare('SELECT * FROM ('+source+') WHERE id=$id').get({'1':JSON.stringify(scope),id});
  expectInput(row,'Record unavailable.',404);
  return row as unknown as T;
}
export function scopedPerson(scope:string[],id:number){return fetchRow<Customer>(scope,personSource(),id)}
function company(scope:string[],id:number){return fetchRow<Company>(scope,companySource,id)}
export function customerDetail(user:Actor,tab:DirectoryTab,id:number){
  const scope=customerScope(user);
  installCustomers();
  const customer=tab==='customers'?scopedPerson(scope,id):null;
  const firm=tab==='companies'?company(scope,id):null;
  const contacts=firm?db().prepare('SELECT id,name,archived FROM ('+personSource()+`) WHERE id IN
    (SELECT customer FROM customer_links WHERE company=$id AND active=1) ORDER BY name,id`).all({'1':JSON.stringify(scope),id}):[];
  const linked=customer?db().prepare('SELECT id,legalName,revision,archived FROM ('+companySource+`) WHERE id IN
    (SELECT company FROM customer_links WHERE customer=$id AND active=1) ORDER BY legalName,id`).all({'1':JSON.stringify(scope),id}):[];
  // A changed CRM contact does not transfer an agreed Corporate contract.
  const companyHistory=firm&&db().prepare("SELECT 1 FROM sqlite_schema WHERE name='corporate_contracts' AND type='table'").get()
    ?`CASE WHEN b.source='corporate-direct' AND b.imported=0
      THEN EXISTS(SELECT 1 FROM corporate_contracts k WHERE k.booking=b.id AND json_extract(k.origin,'$.companyId')=$id)
      ELSE l.customer_id IN (SELECT customer FROM customer_links WHERE active=1 AND company=$id) END`
    :'l.customer_id IN (SELECT customer FROM customer_links WHERE active=1 AND company=$id)';
  const history=db().prepare(`SELECT b.ref,b.status,b.payment,b.guests,b.total,b.paid,b.balance,b.archived,s.date,s.venue,
    ${bookingNameSql()} purchaser,${bookingGuestSql()} attending FROM bookings b JOIN shows s ON s.id=b.show_id
    JOIN customers c ON c.id=b.customer_id JOIN crm_booking_owner l ON l.booking_id=b.id
    WHERE s.venue IN (SELECT value FROM json_each($scope)) AND `+
    (customer?'l.customer_id=$id':companyHistory)+
    ' ORDER BY s.date DESC,b.id DESC').all({scope:JSON.stringify(firm?[firm.location]:scope),id});
  const actions=db().prepare('SELECT action,actor,changes,created FROM customer_actions WHERE subject=? AND entity=? ORDER BY id DESC').all(tab,id);
  const matches=customer&&(customer.email||customer.mobile)?db().prepare(`SELECT id,name,email,mobile FROM (${personSource()})
    WHERE id<>$id AND archived=0 AND ((email<>'' AND lower(email)=lower($email)) OR (mobile<>'' AND mobile=$mobile))
    ORDER BY name,id LIMIT 50`).all({'1':JSON.stringify(scope),id,email:customer.email,mobile:customer.mobile}):[];
  const candidates=matches.map(match=>{
    const preview=customer&&user.role==='owner'?mergePreview(user,customer,scopedPerson(scope,Number(match.id))):null;
    return {id:Number(match.id),name:String(match.name),email:String(match.email),mobile:String(match.mobile),
      signature:preview?.signature??null,refs:preview?.refs??[],companies:preview?.additions.map(a=>String(a.name))??[]};
  });
  return {customer,firm,contacts,linked,history,actions,matches:candidates};
}
function readFields<K extends string>(input:Input,fields:Record<K,string>){
  const data=input.values;
  expectInput(data&&typeof data==='object'&&!Array.isArray(data),'Enter the profile details.');
  const result={} as Record<K,string>;
  for(const key of Object.keys(fields) as K[]){
    const value=(data as Input)[key];
    expectInput(typeof value==='string'&&value.length<=((key==='notes'||key==='dietary')?2000:254)&&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),'Check the profile fields.');
    result[key]=value.trim();
  }
  return result;
}
function saveCompany(input:Input,current:Company|null,scope:string[]){
  const data=readFields(input,companyFields);
  const reason=validateCompanyInput(data);
  expectInput(!reason,reason??'Check the company details.');
  data.billingEmail=data.billingEmail.toLowerCase();
  const vat=validateSouthAfricanVatNumber(data.vatNumber).normalized||null;
  const reg=data.registrationNumber.toUpperCase().replace(/[\s/-]/g,'')||null;
  const match=normalizeCompanyMatchKey(data.legalName);
  const conflict=db().prepare('SELECT id FROM customer_companies WHERE id<>? AND (name_key=? OR vat=? OR registration=?)')
    .get(current?.id??0,match,vat,reg);
  expectInput(!conflict,'A company already uses this name, VAT or registration number.',409);
  const other=db().prepare('SELECT name_key FROM customer_companies WHERE id<>?').all(current?.id??0);
  expectInput(!other.some(row=>normalizeCompanyReviewKey(String(row.name_key))===normalizeCompanyReviewKey(match)),
    'Review the existing company name before creating a variant.',409);
  const venue=current?.location??String(input.venue);
  expectInput(scope.includes(venue),'Choose an authorised venue.',403);
  const result=db().prepare(`INSERT INTO customer_companies(id,venue,data,revision,archived,name_key,vat,registration) VALUES(?,?,?,1,0,?,?,?)
    ON CONFLICT(id) DO UPDATE SET data=excluded.data,name_key=excluded.name_key,vat=excluded.vat,registration=excluded.registration,revision=revision+1`)
    .run(current?.id??null,venue,JSON.stringify(data),match,vat,reg);
  return {id:current?.id??Number(result.lastInsertRowid),changes:(Object.keys(data) as (keyof CompanyValues)[]).filter(k=>current?.[k]!==data[k])};
}
function savePerson(input:Input,current:Customer|null,scope:string[]){
  const data=readFields(input,personFields);
  data.name=data.name.replace(/\s+/g,' ');
  data.email=data.email.toLowerCase();
  expectInput(data.name.length>=2,'Enter a customer name.');
  expectInput(!data.email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email),'Enter a valid email address.');
  if(data.mobile){
    data.mobile=normalizePhoneForComparison(data.mobile);
    expectInput(data.mobile,'Enter a valid mobile number.');
  }
  if(!current||current.email!==data.email||current.mobile!==data.mobile){
    expectInput(data.email||data.mobile||current,'Enter an email address or mobile number.');
    const candidates=db().prepare(`SELECT id,name first_name,email,mobile FROM (${personSource()}) WHERE id<>$id AND archived=0 AND
      ((email<>'' AND lower(email)=$email) OR (mobile<>'' AND mobile=$phone))`).all({'1':JSON.stringify(scope),id:current?.id??0,email:data.email,phone:data.mobile})
      .map(row=>({email:String(row.email),mobile:String(row.mobile),first_name:String(row.first_name)}));
    const hit=findBookingCustomer(candidates,{email:data.email,name:data.name,phone:data.mobile});
    expectInput(!hit&&!candidates.some(r=>r.email&&r.email.toLowerCase()===data.email),
      'Review the matching customer before saving a duplicate contact.',409);
  }
  const venue=current?current.location:String(input.venue);
  expectInput(current||scope.includes(String(venue)),'Choose an authorised venue.',403);
  const id=current?.id??Number(db().prepare('INSERT INTO customers(name) VALUES(?)').run(data.name).lastInsertRowid);
  const changes=(Object.keys(data) as (keyof PersonValues)[]).filter(k=>current?.[k]!==data[k]);
  db().prepare(`INSERT INTO customer_profiles VALUES(?,?,?,1,0,?) ON CONFLICT(customer) DO UPDATE SET
    data=excluded.data,revision=revision+1`).run(id,venue,JSON.stringify(data),current?current.created:new Date().toISOString());
  return {id,changes};
}

export function changeCustomer(access:Access,input:Input){
  const {user}=access,{action,tab,revision,request}=input;
  expectInput((tab==='customers'||tab==='companies')&&Number.isSafeInteger(revision)&&typeof request==='string'&&
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(request),'Check the profile and try again.');
  const create=action==='create';
  expectInput(create?input.id===null:Number.isSafeInteger(input.id),'Choose a record.');
  const fingerprint=createHash('sha256').update(JSON.stringify([user.id,input])).digest('hex');
  return atomic(()=>{
    const scope=staffVenues(user,'bookings:manage');
    expectInput(scope.length,'Booking management access required.',403);
    installCustomers();
    const previous=db().prepare('SELECT * FROM customer_actions WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,'This request has already been used.',409);
      if(tab==='customers')scopedPerson(scope,Number(previous.entity));else company(scope,Number(previous.entity));
      return {id:Number(previous.entity),revision:Number(previous.revision),replay:true};
    }
    const id=Number(input.id);
    const current=create?null:tab==='customers'?scopedPerson(scope,id):company(scope,id);
    expectInput((current?.revision??0)===revision,'Profile changed. Refresh before saving.',409);
    expectInput(!current||!('restricted' in current&&current.restricted),'This profile spans additional venues.',403);
    expectInput(!current?.archived||action==='restore','Restore the profile first.',409);
    let result={id,changes:[] as string[]};
    if(create||action==='edit'){
      if(tab==='customers')result=savePerson(input,current as Customer|null,scope);
      else result=saveCompany(input,current as Company|null,scope);
      expectInput(result.changes.length,'No profile changes.');
    }else if(action==='merge'&&current&&'visits' in current){
      expectInput(user.role==='owner','Owner access required.',403);
      expectInput(Number.isSafeInteger(input.duplicate)&&input.duplicate!==id,'Choose a duplicate customer.');
      result.changes=mergeNativeProfiles(user,current,scopedPerson(scope,Number(input.duplicate)),input.signature,input.reason,request);
    }else if((action==='archive'||action==='restore')&&current){
      expectInput(user.role==='owner','Owner access required.',403);
      const reason=typeof input.reason==='string'?input.reason.trim():'';
      expectInput(reason.length>=3&&reason.length<=255&&!!current.archived===(action==='restore'),'Record the reason for this change.');
      if(tab==='customers')db().prepare(`INSERT INTO customer_profiles VALUES(?,NULL,'{}',1,1,NULL)
        ON CONFLICT(customer) DO UPDATE SET revision=revision+1,archived=?`).run(id,Number(action==='archive'));
      else db().prepare('UPDATE customer_companies SET revision=revision+1,archived=? WHERE id=?').run(Number(action==='archive'),id);
      result.changes=[reason];
    }else if((action==='link'||action==='unlink')&&current&&'visits' in current){
      expectInput(Number.isSafeInteger(input.company),'Choose a company.');
      const firm=company(scope,Number(input.company));
      expectInput(firm.revision===input.companyRevision,'Company changed. Review the link again.',409);
      expectInput(!firm.archived||action==='unlink','Restore this company first.',409);
      expectInput(current.location?current.location===firm.location:db().prepare(`SELECT 1 FROM bookings b JOIN shows s ON b.show_id=s.id
        JOIN crm_booking_owner l ON l.booking_id=b.id WHERE l.customer_id=? AND s.venue=?`).get(id,firm.location),'Company and customer need a common venue.',409);
      const prior=db().prepare('SELECT active FROM customer_links WHERE company=? AND customer=?').get(firm.id,id);
      expectInput(!!prior?.active===(action==='unlink'),'This association changed. Refresh before saving.',409);
      db().prepare(`INSERT INTO customer_links VALUES(?,?,?) ON CONFLICT(customer,company) DO UPDATE SET active=excluded.active`)
        .run(id,firm.id,Number(action==='link'));
      db().prepare(`INSERT INTO customer_profiles VALUES(?,NULL,'{}',1,0,NULL)
        ON CONFLICT(customer) DO UPDATE SET revision=revision+1`).run(id);
      result.changes=[firm.legalName];
    }else expectInput(false,'Choose a profile action.');
    db().prepare(`INSERT INTO customer_actions(request,fingerprint,subject,entity,revision,actor,action,changes)
      VALUES(?,?,?,?,?,?,?,?)`).run(request,fingerprint,tab,result.id,Number(revision)+1,user.id,String(action),JSON.stringify(result.changes));
    audit(user.id,'customer.'+action,tab+'/'+result.id,{revision:Number(revision)+1});
    return {id:result.id,revision:Number(revision)+1,replay:false};
  },access.checkFresh);
}
