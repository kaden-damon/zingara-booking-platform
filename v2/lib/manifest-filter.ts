import type {Manifest} from './manifest';
import type {Zone} from './common';

export function manifestView(rows:Manifest['rows'],query:string,status:string,section:string,reply:string,sort:string){
  const needle=query.trim().toLowerCase();
  const selected=rows.filter(r=>{
    if(status==='active'?!r.active:status==='arrived'?!r.entered:status==='partial'?!r.entered||r.entered===r.tickets:
      status==='unassigned'?!r.unassigned:status==='review'?r.entered!==null:status!=='all'&&status!==r.status)return false;
    if(section&&!r.sections.some(k=>k===section)||reply&&reply!==r.rsvp)return false;
    return !needle || [r.ref,r.name,r.purchaser,r.company,r.area,...r.tables,...r.names].some(v=>v.toLowerCase().includes(needle));
  });
  const compare=(a:string,b:string)=>a.localeCompare(b,'en-ZA',{numeric:true});
  selected.sort((a,b)=>(sort==='balance'?b.balance-a.balance:sort==='name'?compare(a.name,b.name):
    sort==='section'?compare(a.area,b.area):sort==='status'?compare(a.label,b.label):
    compare(a.tables.join(' ')||'Unassigned',b.tables.join(' ')||'Unassigned'))||compare(a.ref,b.ref));
  const totals=selected.reduce((n,r)=>({guests:n.guests+r.guests,entered:n.entered+(r.entered??0),
    review:n.review+(r.entered===null?1:0),balance:n.balance+r.balance}),{guests:0,entered:0,review:0,balance:0});
  return {selected,totals};
}

type Party=Manifest['rows'][number];
export function arrivalLabel(row:Party){
  return row.entered===null?(row.imported?'Imported · Unreconciled':'Unreconciled'):row.entered+' of '+row.tickets+' checked in';
}
export type FloorLine={zone:Zone|null;code:string;status:string;notes:string;guests:number;party:Party|null;primary:boolean};

// A zone entitlement can cover several tables. Hold the numbers on the
// first row in that zone unless staff explicitly selected individual chairs.
// Attribute the financial agreement once across all included sections.
export function manifestFloor(tables:Manifest['tables'],selected:Party[],section:string,query:string){
  const rows:FloorLine[]=[];
  const claims=new Map<string,Manifest['tables']>();
  const needle=query.trim().toLowerCase();
  for(const table of tables){
    if(table.ref){
      const list=claims.get(table.ref)??[];
      list.push(table);
      claims.set(table.ref,list);
    }else if((!section||table.zone===section)&&(!needle||table.code.toLowerCase().includes(needle))){
      rows.push({...table,party:null,primary:false,guests:0});
    }
  }
  for(const party of selected){
    const units=claims.get(party.ref)??[];
    const remaining=new Map<Zone|null,number>(party.allocations.map(a=>[a.zoneId,a.pax]));
    const unallocated=party.guests-party.allocations.reduce((sum,a)=>sum+a.pax,0);
    if(unallocated>0)remaining.set(null,unallocated);
    const manual=units.some(t=>t.seats>0);
    const group:FloorLine[]=[];
    for(const unit of units){
      const available=remaining.get(unit.zone)??0;
      const guests=manual?Math.min(available,unit.seats):available;
      if(available)remaining.set(unit.zone,available-guests);
      if(section&&unit.zone!==section)continue;
      group.push({zone:unit.zone,code:unit.code,notes:[party.notes,unit.notes].filter(Boolean).join('\n'),guests,party,primary:false,
        status:!guests?'Part of multi-table assignment':party.status==='checked_in'?'Checked In':'Reserved'});
    }
    for(const [zone,guests] of remaining){
      if(!guests||section&&zone!==section)continue;
      group.push({zone,code:'Requires floor assignment',status:'Requires floor assignment',
        notes:party.notes,guests,party,primary:false});
    }
    if(group.length)group[0].primary=true;
    for(const part of party.distribution?.byZone??[]){
      const line=group.find(l=>l.zone===part.zone);
      if(line)line.notes=[part.summary,line.notes].filter(Boolean).join('\n');
    }
    rows.push(...group);
  }
  return rows.sort((a,b)=>(a.zone??'z').localeCompare(b.zone??'z')||
    a.code.localeCompare(b.code,'en-ZA',{numeric:true})||(a.party?.ref??'').localeCompare(b.party?.ref??''));
}
