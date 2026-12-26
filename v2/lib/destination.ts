// Route and parameter allowlist. Never forward a user-supplied origin, session,
// arbitrary query, password or reference search to the sign-in page.
export function returnTo(candidate:unknown){
  if(typeof candidate!=='string'||candidate.length>520)return '/';
  if(candidate==='security'||candidate==='operations')return '/'+candidate;
  if(!/^\/[a-z]+(?:\/[a-z]+){0,2}(?:\?|$)/.test(candidate))return '/';
  const target=new URL(candidate,'http://localhost:4270');
  const fields:Record<string,string[]>={
    '/training':[],'/issues':['venue','id','status','page','mine'],'/audit':['venue','older','outcome'],'/reports/tickets':['venue','from','to','bookingType','paymentStatus','performanceId','page'],'/reports/financial':['show','venue','from','to'],'/customers':['id','venue','page'],'/calendar':['month','venue','show'],'/floor':['show','booking'],'/complimentary':['show','ref'],'/bookings':['promo','show','selected','page','archived'],
    '/book/balance':['link'],'/book':['policy','ref','show','attendance','mine','venue','date','location','expectedLocation'],'/payments':['ref'],'/payments/reviews':[],'/payments/reconciliation':['venue','id'],
    '/communications/reviews/guest':['invitation'], '/communications/reviews':['id'], '/communications/reviews/report':['month','venue','basis'],
    '/communications/staff':[],'/communications/compose':['ref'],'/communications/daily':[],'/communications':['mine','id','page','issues'],'/enquiries':['show'],'/enquiries/secret':[],'/reports':['show','promo'],
    '/arrivals':['show'],'/arrivals/manifest':['show'],'/settings':[],'/settings/promotions':[],'/operations':[],'/operations/maintenance':[],'/security':[]
  };
  if(!Object.hasOwn(fields,target.pathname))return '/';
  const query=new URLSearchParams();
  for(const k of fields[target.pathname]){
    const value=target.searchParams.get(k);
    if(value&&/^[\w-]{1,90}$/.test(value))query.set(k,value);
  }
  return target.pathname+(query.size?'?'+query:'');
}
