// Route and parameter allowlist. Never forward a user-supplied origin, session,
// arbitrary query, password or reference search to the sign-in page.
export function returnTo(candidate:unknown){
  if(typeof candidate!=='string'||candidate.length>520)return '/';
  const path=candidate.split('?')[0];
  if(['/verification','/report-a-scam','/scam-reports','/communications/reviews/published'].includes(path))return path;
  if(candidate==='/communications?preferences=1')return candidate;
  if(candidate==='security'||candidate==='operations')return '/'+candidate;
  if(/^\/find-booking(?:\?|$)/.test(candidate)){
    const params=new URL(candidate,'http://localhost:4270').searchParams;
    const reference=params.get('reference')?.trim().toUpperCase(),location=params.get('location')?.trim().toLowerCase();
    const safe=new URLSearchParams();
    if(reference&&params.getAll('reference').length===1&&/^ZNG-[A-Z0-9]{6}$/.test(reference))safe.set('reference',reference);
    if(location&&params.getAll('location').length===1&&['cape town','cape-town','joburg','johannesburg','jhb'].includes(location))
      safe.set('location',location==='cape town'?'cape-town':location);
    return '/find-booking'+(safe.size?'?'+safe:'');
  }
  if(!/^\/[a-z]+(?:\/[a-z]+){0,2}(?:\?|$)/.test(candidate))return '/';
  const target=new URL(candidate,'http://localhost:4270');
  const fields:Record<string,string[]>={
    '/bookings/new':['show','slot'],
    '/reports/daily':['venue','date'],
    '/reports/management':['venue','bookingCreatedFrom','bookingCreatedTo','performanceFrom','performanceTo','performanceId','dayOfWeek','seatingZone','bookingType','bookingStatus','paymentStatus','source'],
    '/reports/forecast':['venue','scope','performanceFrom','performanceTo','performanceId','dayOfWeek','seatingZone','bookingType','bookingStatus','paymentStatus','source'],
    '/corporate':['ref','mode','show','enquiry','slot'],'/quotes':['ref','page'],'/book/quotation':['ref','version'],'/training':[],'/issues':['venue','id','status','page','mine'],'/audit':['venue','older','outcome'],'/reports/failures':['from','to','venue','performanceDate','zone','reason','page'],'/reports/tickets':['venue','from','to','bookingType','paymentStatus','performanceId','page'],'/reports/financial':['show','venue','from','to'],'/customers':['id','venue','page'],'/calendar':['month','venue','show'],'/floor':['show','booking'],'/complimentary':['show','ref','slot'],'/bookings':['promo','show','selected','page','archived'],
    '/book/balance':['link'],'/book':['policy','ref','show','attendance','mine','venue','date','location','expectedLocation'],'/payments/accounts':['ref','venue','version','page','booking','new','requests'],'/payments':['ref'],'/payments/reviews':[],'/payments/reconciliation':['venue','id'],
    '/communications/reviews/guest':['invitation'], '/communications/reviews':['id'], '/communications/reviews/notifications':[],'/communications/reviews/report':['month','venue','basis'],
    '/communications/feedback':['id','venue','page'],'/communications/feedback/guest':['invitation'],
    '/communications/operations':['venue'],'/communications/staff':[],'/communications/compose':['ref'],'/communications/daily':[],'/communications':['mine','id','page','issues'],'/enquiries':['show'],'/enquiries/secret':[],'/reports':['show','promo'],
    '/arrivals':['show'],'/arrivals/manifest':['show','kind'],'/settings':[],'/settings/promotions':[],'/operations':['period','booking'],'/operations/maintenance':[],'/security':[]
  };
  if(!Object.hasOwn(fields,target.pathname))return '/';
  const query=new URLSearchParams();
  for(const k of fields[target.pathname]){
    const value=target.searchParams.get(k);
    if(!value||target.searchParams.getAll(k).length!==1)continue;
    if(k==='slot'?/^[1-9]\d*_(cape-town|johannesburg)_\d{4}-\d\d-\d\d_\d{4}$/.test(value):
      target.pathname==='/bookings/new'?/^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value)):
      k==='kind'?['floor','daily'].includes(value):
      k==='dayOfWeek'?/^[0-6](,[0-6]){0,6}$/.test(value):
      k==='seatingZone'?['all','Golden Circle','Middle Ring','Private Booths','Royal Balcony'].includes(value):
      /^[\w-]{1,90}$/.test(value))query.set(k,value);
  }
  return target.pathname+(query.size?'?'+query:'');
}
