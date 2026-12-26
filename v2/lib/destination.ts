// Route and parameter allowlist. Never forward a user-supplied origin, session,
// arbitrary query, password or reference search to the sign-in page.
export function returnTo(candidate:unknown){
  if(typeof candidate!=='string'||candidate.length>520)return '/';
  if(candidate==='security'||candidate==='operations')return '/'+candidate;
  if(!/^\/[a-z]+(?:\/[a-z]+)?(?:\?|$)/.test(candidate))return '/';
  const target=new URL(candidate,'http://localhost:4270');
  const fields:Record<string,string[]>={
    '/floor':['show','booking'],'/bookings':['show','selected','page','archived'],
    '/book':['policy','ref','show','attendance','mine','venue','date','location','expectedLocation'],'/payments':['ref'],
    '/communications':['mine','id','page'],'/enquiries':['show'],'/reports':['show'],
    '/arrivals':['show'],'/arrivals/manifest':['show'],'/settings':[],'/operations':[],'/security':[]
  };
  if(!Object.hasOwn(fields,target.pathname))return '/';
  const query=new URLSearchParams();
  for(const k of fields[target.pathname]){
    const value=target.searchParams.get(k);
    if(value&&/^[\w-]{1,90}$/.test(value))query.set(k,value);
  }
  return target.pathname+(query.size?'?'+query:'');
}
