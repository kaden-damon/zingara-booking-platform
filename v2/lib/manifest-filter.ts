import type {Manifest} from './manifest';

export function manifestView(rows:Manifest['rows'],query:string,status:string,section:string,reply:string,sort:string){
  const needle=query.trim().toLowerCase();
  const selected=rows.filter(r=>{
    if(status==='active'?!r.active:status==='arrived'?!r.entered:status==='partial'?!r.entered||r.entered===r.guests:
      status==='unassigned'?r.tables.length>0:status==='review'?r.entered!==null:status!=='all'&&status!==r.status)return false;
    if(section&&!r.sections.some(k=>k===section)||reply&&reply!==r.rsvp)return false;
    return !needle || [r.ref,r.name,r.purchaser,r.area,...r.tables,...r.names].some(v=>v.toLowerCase().includes(needle));
  });
  const compare=(a:string,b:string)=>a.localeCompare(b,'en-ZA',{numeric:true});
  selected.sort((a,b)=>(sort==='balance'?b.balance-a.balance:sort==='name'?compare(a.name,b.name):
    sort==='section'?compare(a.area,b.area):sort==='status'?compare(a.label,b.label):
    compare(a.tables.join(' ')||'Unassigned',b.tables.join(' ')||'Unassigned'))||compare(a.ref,b.ref));
  const totals=selected.reduce((n,r)=>({guests:n.guests+r.guests,entered:n.entered+(r.entered??0),
    review:n.review+(r.entered===null?1:0),balance:n.balance+r.balance}),{guests:0,entered:0,review:0,balance:0});
  return {selected,totals};
}
