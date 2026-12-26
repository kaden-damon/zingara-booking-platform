// Disconnected Sales → Accounts. The release checks the named, active converter
// in the route before the service-only RPC. No banking document, link, delivery,
// Xero connection or posting is provisioned here.
import assert from 'node:assert/strict';
import {asRole} from './pg-dispatch.mjs';
import {assertFixture} from './pg-release.mjs';

export async function verifyQuoteConversion(pg,fixture,converters,{src,one,service,directDenied,rejects,snapshot}) {
  assertFixture(pg);
  const {canCreateXeroInvoice,canCreateXeroQuote}=src('xero/access');
  const {canConvertRequestedQuote}=src('xero/invoiceRequests');
  const {validateXeroDraftFields}=src('xero/draftValidation');
  const {calculateXeroDocumentTotals}=src('xero/documentMath');
  const profile=async actor=>one(pg,`select s.id,s.active,s.user_id auth,s.full_name,r.name role,
    array_agg(p.key) permissions from staff_profiles s join roles r on r.id=s.role_id
    join role_permissions rp on rp.role_id=s.role_id join permissions p on p.id=rp.permission_id
    where s.id=$1 and s.user_id=$2 and 'cape-town'=any(s.venue_scope)
    group by s.id,r.name`,[actor.id,actor.auth]);
  const sales=await profile(fixture.staff[1]);
  // All three profiles use one PostgreSQL client. Only the lock tests use
  // concurrent calls, with a separate client for each competing writer.
  const accounts=[];
  for(const converter of converters)accounts.push(await profile(converter));
  const mayConvert=actor=>canConvertRequestedQuote(actor,
    canCreateXeroInvoice({permissions:actor.permissions,roleName:actor.role}));
  assert.ok(sales.active&&canCreateXeroQuote(sales.permissions)&&!mayConvert(sales));
  assert.ok(!mayConvert(await profile(fixture.staff[11])));
  for(const actor of accounts){
    assert.ok(mayConvert(actor)&&!canCreateXeroQuote(actor.permissions));
    assert.ok(!mayConvert({...actor,active:false})&&!mayConvert({...actor,permissions:[]}));
  }

  const company=await one(pg,"insert into companies(legal_name) values ('QA quotation') returning id");
  const source=await one(pg,`insert into corporate_requests(company_name,contact_name,email,company_id,
    contact_customer_id,guest_count,preferred_event_date,seating_preference,notes)
    values ('QA quotation','Fixture buyer','sales@example.invalid',$1,$2,73,current_date+96,
      'Middle Ring','__zingara_corporate_request_meta__:{"locationAcknowledgement":"Cape Town"}')
    returning id,current_date::text today,(current_date+7)::text expiry,preferred_event_date::text performance`,
    [company.id,fixture.customer]);
  // Mixed VAT and four-decimal units from the release's xeroFoundation.test.ts.
  const items=[
    {description:'Middle Ring Dinner, show and Zingara welcome drink',quantity:'73',unitPrice:'1182.6087',taxCode:'OUTPUT',taxRatePercent:'15'},
    {description:'Show Gratuity 12.5%',quantity:'1',unitPrice:'12410',taxCode:'NONE',taxRatePercent:null},
    {description:'Halal surcharge',quantity:'4',unitPrice:'434.7826',taxCode:'OUTPUT',taxRatePercent:'15'},
  ];
  function draft(count){
    const lines=items.slice(0,count).map(line=>({...line,mappingCategory:null}));
    const fields={amountType:'exclusive',customerName:'QA quotation',billingAddress:'Fixture venue',
      customerEmail:'sales@example.invalid',documentDate:source.today,guestCount:'73',lines};
    assert.deepEqual(validateXeroDraftFields(fields),{});
    const totals=calculateXeroDocumentTotals(lines,fields.amountType);
    return {kind:'quote',venue:'cape-town',company_id:company.id,contact_customer_id:fixture.customer,
      source_corporate_request_id:source.id,billing_address:fields.billingAddress,customer_name:fields.customerName,
      customer_email:fields.customerEmail,performance_date:source.performance,performance_time:'19:00',
      seating_summary:'Middle Ring',guest_count:Number(fields.guestCount),customer_notes:'QA quotation',
      payment_terms:'Fictional quotation terms',document_date:source.today,valid_until:source.expiry,
      line_amount_type:fields.amountType,lines:totals.lines,subtotal_cents:totals.subtotalCents,
      tax_cents:totals.taxCents,total_cents:totals.totalCents};
  }
  const original=draft(2),revision=draft(3);
  assert.equal(original.total_cents,11169000);
  assert.deepEqual([revision.subtotal_cents,revision.tax_cents,revision.total_cents],[10047957,1321043,11369000]);
  const state=async()=>JSON.stringify((await pg.query(`select
    (select jsonb_agg(b order by id) from bookings b) bookings,
    (select jsonb_agg(t order by id) from tickets t) tickets,
    (select jsonb_agg(p order by id) from payments p) payments,
    (select jsonb_agg(r order by id) from corporate_requests r) enquiries,
    (select jsonb_agg(q order by id) from xero_sync_outbox q) queued,
    (select count(*) from xero_quote_email_deliveries) deliveries,
    (select count(*) from xero_quote_acceptance_links) links`)).rows);
  const untouched=await state();
  const actorArgs=actor=>[actor.auth,actor.id,actor.full_name,actor.role];
  const actorSql=`p_actor_auth_user_id=>$1,p_actor_staff_profile_id=>$2,p_actor_name=>$3,
    p_actor_role=>$4,p_actor_location_scope=>'{cape-town}'`;
  const versioned=`${actorSql},p_document_id=>$5,p_expected_version=>$6`;
  const sql={
    create:`select id from create_xero_document_draft_atomic(${actorSql},p_document=>$5)`,
    revise:`select version from update_xero_document_draft_atomic(${versioned},p_document=>$7)`,
    accept:`select status from accept_xero_quote_atomic(${versioned},p_accepted_by=>'Fixture buyer',
      p_evidence=>'Fictional confirmation of revised terms')`,
    request:`select invoice_requested_version from request_xero_invoice_atomic(${versioned})`,
    convert:`select id from convert_xero_quote_to_invoice_draft_atomic(${versioned})`,
    link:`select create_xero_quote_acceptance_link(p_document_id=>$1,p_expected_version=>2,
      p_token_hash=>repeat('0',64),p_banking_document_id=>null,p_expires_at=>now()+interval '1 day')`,
  };
  const args=[...actorArgs(sales),original];
  await directDenied(sql.create,args);
  const quote=await service(sql.create,args);
  const version=(n,actor=sales)=>[...actorArgs(actor),quote.id,n];
  const revise=[...version(1),revision],current=version(2);
  const converter=accounts[1];
  const convert=version(2,converter);
  for(const [query,params] of [[sql.revise,revise],[sql.accept,current],[sql.request,current],
    [sql.convert,convert],[sql.link,[quote.id]]]) await directDenied(query,params);
  const reject=(query,params,code)=>rejects(pg,()=>service(query,params),code);
  await reject(sql.revise,[...version(1),{...revision,kind:'invoice'}],'DOCUMENT_KIND_IMMUTABLE');
  assert.equal((await service(sql.revise,revise)).version,2);
  await reject(sql.revise,revise,'DOCUMENT_CHANGED');
  await reject(sql.link,[quote.id],'BANKING_DOCUMENT_NOT_ACTIVE');
  await reject(sql.accept,version(1),'DOCUMENT_CHANGED');
  await reject(sql.request,current,'QUOTE_NOT_ELIGIBLE');
  await reject(sql.convert,convert,'QUOTE_NOT_ACCEPTED');
  assert.equal((await service(sql.accept,current)).status,'accepted');
  await reject(sql.accept,current,'DOCUMENT_CHANGED');
  await reject(sql.revise,[...current,original],'DOCUMENT_CHANGED');
  await reject(sql.request,version(1),'QUOTE_NOT_ELIGIBLE');
  await reject(sql.convert,convert,'INVOICE_NOT_REQUESTED');
  assert.equal((await service(sql.request,current)).invoice_requested_version,2);
  await reject(sql.request,current,'INVOICE_ALREADY_REQUESTED');
  await reject(sql.convert,version(1,converter),'QUOTE_NOT_ACCEPTED');

  // Force interruption after all conversion writes but before commit. Neither a
  // draft, version, audit event nor converted status may survive the rollback.
  const before=await snapshot(pg);
  await asRole(pg,'service_role',async tx=>{
    const tentative=await one(tx,sql.convert,convert);
    assert.ok(tentative.id&&tentative.id!==quote.id);
    await tx.rollback();
  });
  assert.ok(before===await snapshot(pg),'Interrupted conversion left partial records');
  const invoice=await service(sql.convert,convert);
  await reject(sql.convert,convert,'QUOTE_NOT_ACCEPTED');
  await reject(sql.request,current,'QUOTE_NOT_ELIGIBLE');
  const proof=await one(pg,`select q.status='converted' and q.accepted_version=q.version and q.version=2
    and q.invoice_requested_version=2 and q.invoice_requested_by_staff_profile_id=$3
    and q.accepted_by='Fixture buyer' and q.acceptance_evidence='Fictional confirmation of revised terms'
    and q.invoice_requested_at>=q.accepted_at accepted,
    d.id=$2 and d.kind='invoice' and d.status='draft' and d.version=1 and d.sync_status='local_only'
    and d.xero_document_id is null and d.created_by_staff_profile_id=$4 and d.source_booking_id is null
    and d.company_id=$5 and d.contact_customer_id=$6 and d.source_corporate_request_id=$7 local,
    d.currency_code='ZAR' and d.line_amount_type='exclusive' and d.lines=q.lines and d.payment_terms=q.payment_terms
    and d.customer_email=q.customer_email and d.billing_address=q.billing_address and d.guest_count=q.guest_count
    and d.performance_date=q.performance_date and d.performance_time=q.performance_time terms,
    d.lines,d.subtotal_cents,d.tax_cents,d.total_cents,
    (select snapshot=to_jsonb(d) from xero_document_versions where document_id=d.id) frozen,
    (select array_agg(action order by action) from audit_events where entity_id=q.id::text
      and actor_auth_user_id=$8 and actor_staff_profile_id=$3 and outcome='success') sales,
    (select after_values->>'invoiceDraftReference'=d.local_reference and after_values->>'quoteReference'=q.local_reference
      from audit_events where entity_id=d.id::text and action='xero_quote_converted_to_invoice_draft'
      and actor_auth_user_id=$9 and actor_staff_profile_id=$4 and outcome='success') conversion
    from xero_documents q join xero_documents d on d.source_quote_id=q.id where q.id=$1`,
    [quote.id,invoice.id,sales.id,converter.id,company.id,fixture.customer,source.id,sales.auth,converter.auth]);
  assert.deepEqual(proof,{accepted:true,local:true,terms:true,lines:revision.lines,subtotal_cents:revision.subtotal_cents,
    tax_cents:revision.tax_cents,total_cents:revision.total_cents,frozen:true,conversion:true,
    sales:['xero_invoice_requested','xero_quote_accepted','xero_quote_draft_created','xero_quote_draft_revised']});
  const versions=await pg.query(`select version,snapshot->>'status' status,snapshot->'lines' lines,
    snapshot->'total_cents' total from xero_document_versions where document_id=$1 order by version`,[quote.id]);
  assert.deepEqual(versions.rows,[{version:1,status:'draft',lines:original.lines,total:original.total_cents},
    {version:2,status:'revised',lines:revision.lines,total:revision.total_cents}]);
  assert.ok(untouched===await state(),'Quotation changed an enquiry, booking, payment, ticket or outbox');
  return {quoteRevisions:versions.rows.length,quoteDirectDenials:2*Object.keys(sql).length,
    quoteNamedProfiles:accounts.length,quoteConversionRollback:1,quoteConvertedDrafts:1,quoteInvoiceCents:proof.total_cents};
}
