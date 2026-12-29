import {createHash,randomUUID} from 'node:crypto';
import {atomic,audit,db} from './db';
import {zones,type Actor,type Zone} from './common';
import {placementError,type Layout,type LayoutCommand,type LayoutPreview,type LayoutRef,type Plan,type Position} from './floor-model';
import {FloorError,floorVenue,installFloor,referencePosition,requireFloorAccess,requireLayoutVersion,readFloorInTransaction} from './floor-store';

type Place=Position & {zone:Zone;code:string};
type Version=Layout & {geometry:string};
const reference:Layout={id:'reference',revision:1,name:'Reference floor'};
const identity=(t:Pick<Place,'zone'|'code'>)=>t.zone+'/'+t.code;

function catalogue(venue:string):Layout[]{
  const rows=db().prepare(`SELECT l.id,l.revision,l.name FROM floor_layouts l
    WHERE l.venue=? AND l.revision=(SELECT max(revision) FROM floor_layouts WHERE id=l.id)
    ORDER BY l.name COLLATE NOCASE,l.id`).all(venue);
  return [reference,...rows.map(r=>({id:String(r.id),revision:Number(r.revision),name:String(r.name)}))];
}
export function layouts(staff:Actor,show:number) {
  requireFloorAccess(staff,show);
  installFloor();
  return catalogue(floorVenue(show));
}

function geometry(plan:Plan,original=false) {
  const physical=plan.units.filter(t=>!t.kind);
  if(!physical.length)throw new FloorError('This show has no mapped tables.');
  // Quarantined rows stay outside plan.units, but their labels still make
  // any layout preview or adoption ambiguous.
  const labels=[...physical,...plan.inventory].map(t=>t.code.trim().toLowerCase());
  if(new Set(labels).size!==labels.length)throw new FloorError('Review duplicate table numbers first.',409);
  return physical.map(table=>{
    const {zone,code}=table;
    const {x,y,r}=original?referencePosition(table.referenceCode??code)!:table;
    return {zone,code,x,y,r,...(!original&&table.shape?{shape:table.shape}:{})};
  });
}

function version(plan:Plan,source:LayoutRef):Version {
  requireLayoutVersion(plan.show,source);
  if(source.id===reference.id)return {...reference,geometry:JSON.stringify(geometry(plan,true))};
  return db().prepare('SELECT id,revision,name,geometry FROM floor_layouts WHERE id=? AND revision=?')
    .get(source.id,source.revision) as unknown as Version;
}

export function previewLayout(staff:Actor,show:number,ref:LayoutRef):LayoutPreview {
  requireFloorAccess(staff,show);
  installFloor();
  const store=db();
  store.exec('BEGIN');
  try {
    const plan=readFloorInTransaction(staff,show);
    const {id,name,revision,geometry:encoded}=version(plan,ref);
    const places:LayoutPreview['places']=[];
    const unmatched=plan.inventory.map(t=>t.code);
    const source:Place[]=JSON.parse(encoded);
    const entries=new Map(source.map(t=>[identity(t),t]));
    geometry(plan); // Refuse ambiguous target codes before resolving any positions.
    for(const table of plan.units){
      if(table.kind){unmatched.push(table.code);continue;}
      const key=identity(table);
      const place=entries.get(key);
      if(!place)unmatched.push(zones[table.zone]+' '+table.code);
      else {
        places.push({id:table.id,x:place.x,y:place.y,r:place.r,shape:place.shape??null});
        entries.delete(key);
      }
    }
    for(const place of entries.values())unmatched.push(zones[place.zone]+' '+place.code);
    store.exec('COMMIT');
    return {layout:{id,name,revision},places,unmatched,revision:plan.revision};
  } catch(error) {
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}

export function saveLayout(staff:Actor,command:LayoutCommand,checkAccess?:()=>void):Layout {
  requireFloorAccess(staff,command?.show);
  const name=typeof command?.name==='string'?command.name.trim().normalize('NFC'):'';
  if(!name || name.length>60 || !Number.isSafeInteger(command.show) || !Number.isSafeInteger(command.revision) ||
     typeof command.key!=='string' || !/^[a-f0-9-]{36}$/i.test(command.key) ||
     !['create','rename','duplicate','update'].includes(command.action))
    throw new FloorError('Choose a show and a name of 1 to 60 characters.');
  const {action,key,source,show}=command;
  const amend=action==='rename' || action==='update';
  if((action==='create')!==(source===undefined) || (amend && source?.id===reference.id))
    throw new FloorError('Choose a reusable venue layout.');
  installFloor();
  return atomic(()=>{
    const venue=floorVenue(show);
    const store=db();
    const digest=createHash('sha256').update(JSON.stringify([staff.id,show,command.revision,action,name,source])).digest('hex');
    const replay=store.prepare('SELECT id,revision,name,digest FROM floor_layouts WHERE operation=? AND venue=?').get(key,venue);
    if(replay){
      if(replay.digest!==digest)throw new FloorError('A different change used this save reference.',409);
      const result={id:String(replay.id),revision:Number(replay.revision),name:String(replay.name)};
      requireLayoutVersion(show,result);
      return result;
    }
    const plan=readFloorInTransaction(staff,show);
    if(plan.revision!==command.revision)throw new FloorError('The show changed. Reopen it before saving a layout.',409);
    const previous=source===undefined?null:version(plan,source);
    const id=amend?previous!.id:randomUUID();
    const revision=amend?previous!.revision+1:1;
    if(catalogue(venue).some(layout=>layout.id!==id && layout.name.toLowerCase()===name.toLowerCase()))
      throw new FloorError('That layout name is already in use.',409);
    let encoded:string;
    if(action==='create' || action==='update'){
      const current=geometry(plan);
      for(const table of plan.units){
        const issue=placementError(table,plan.units);
        if(issue)throw new FloorError(issue);
      }
      if(action==='update'){
        const old:Place[]=JSON.parse(previous!.geometry);
        const present=new Set(current.map(identity));
        if(old.length!==current.length || old.some(t=>!present.has(identity(t))))
          throw new FloorError('These tables differ from the layout. Save a new layout instead.',409);
      }
      encoded=JSON.stringify(current);
    }else encoded=previous!.geometry;
    store.prepare(`INSERT INTO floor_layouts(id,revision,venue,name,geometry,actor,operation,digest)
      VALUES(?,?,?,?,?,?,?,?)`).run(id,revision,venue,name,encoded,staff.id,key,digest);
    audit(staff.id,'floor.layout.'+action,id,{show,venue,revision,source:previous?{id:previous.id,revision:previous.revision}:undefined});
    return {id,name,revision};
  },checkAccess);
}
