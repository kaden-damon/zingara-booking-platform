'use client';
import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Maximize2, Minus, Plus, Fullscreen, Shrink } from 'lucide-react';
import { zones } from '../../lib/common';
import { canvas, center, snapPosition, placementError, eligibleChairTable, type Unit, type Party, type Seat } from '../../lib/floor-model';
import {chairLocations,chairRadius,tableShape} from '../../lib/floor-geometry';
import style from './floor.module.css';

const FloatingTable = memo(function FloatingTable({unit,selected,active,invalid}:{
  unit: Unit; selected:boolean; active:boolean; invalid:boolean;
}) {
  const {x,y,r,zone,code} = unit;
  const {kind,width,height}=tableShape(unit);
  const booked = !!(unit.assignment || unit.locked);
  return <g transform={`translate(${x} ${y})`}
    className={style.unit} data-zone={zone} data-selected={selected} data-fit={active}
    data-booked={booked} data-blocked={!booked && (!unit.max||unit.status!=='available')}
    data-error={invalid}>
    {selected && <circle r="36" className={style.halo}/>}
    <g transform={`rotate(${r})`}>
      {chairLocations(unit).map(s=><circle key={s.slot} data-slot={s.slot} className={style.chair}
        r={chairRadius} cx={s.x} cy={s.y}/>)}
      {kind!=='round'?<rect className={style.wood} x={-width/2} y={-height/2} rx={kind==='booth'?9:4} width={width} height={height}/>
        : <circle className={style.wood} r={width/2}/>}
    </g>
    <text y="5" textAnchor="middle">{code}</text>
    {unit.note && <circle r="5" cx="23" cy="-24" fill="var(--accent)" stroke="var(--bg)"/>}
    {booked && <path d="M-7,10 H7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>}
    <circle r="32" fill="transparent"/>
    {selected&&<g transform={`rotate(${r})`} data-rotate="true" className={style.handle}>
      <line x1="0" x2="0" y1={-height/2-10} y2={-height/2-26}/>
      <circle cx="0" cy={-height/2-26} r="8"/>
    </g>}
  </g>;
});

export function FloorMap({units,selected,fits,select,move,disabled,choosing,seats,pick}:{
  units:Unit[]; selected:number|null; fits:Set<number>; select:(t:Unit)=>void;
  move:(t:Unit)=>void; disabled:boolean;
  choosing?:Party; seats:Seat[];pick:(id:number,n:number)=>void;
}) {
  const [snap,setSnap] = useState('rings');
  const [expanded,expand]=useState(false);
  const [zoom,setZoom] = useState(1);
  const [preview,setPreview] = useState<Unit|null>(null);
  const drag = useRef<{original:Unit; x:number; y:number; pointer:number;rotation:boolean}|null>(null);
  const pointers=useRef(new Map<number,{x:number;y:number}>());
  const pinch=useRef<{distance:number;scale:number}|null>(null);
  const focus=useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const map = useRef<SVGSVGElement>(null);
  const error = preview ? placementError(preview,units) : '';
  const members=units.filter(t=>t.parent!=null);
  useEffect(()=>{
    if(!expanded)return;
    const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){expand(false);focus.current?.focus();}};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[expanded]);

  function point(e:PointerEvent) {
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(map.current!.getScreenCTM()!.inverse());
  }
  function start(event:PointerEvent<SVGGElement>,unit:Unit) {
    if (disabled || event.button!==0 || !event.isPrimary||pointers.current.size>1) return;
    const p=point(event);
    drag.current={original:unit,x:p.x,y:p.y,pointer:event.pointerId,
      rotation:!!(event.target as Element).closest('[data-rotate]')};
  }
  function cancel() {
    pointers.current.clear();
    pinch.current=null;
    drag.current=null;
    setPreview(null);
  }
  function distance(){
    const [a,b]=pointers.current.values();
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
  }
  function pan(event:PointerEvent<SVGSVGElement>){
    if(event.button!==0)return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pointers.current.size===2){
      pinch.current={distance:distance(),scale:zoom};
      drag.current=null;setPreview(null);
    }
  }
  function track(event:PointerEvent) {
    const previous=pointers.current.get(event.pointerId);
    if(!previous)return;
    pointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pinch.current){
      if(pointers.current.size===2)setScale(pinch.current.scale*distance()/pinch.current.distance);
      return;
    }
    const current=drag.current;
    if(!current){panel.current?.scrollBy(previous.x-event.clientX,previous.y-event.clientY);return;}
    if(current.pointer!==event.pointerId)return;
    const {original,x,y}=current;
    const p=point(event);
    if (Math.hypot(p.x-x,p.y-y)<4) {setPreview(null);return;}
    if(current.rotation){
      const angle=Math.round(Math.atan2(p.y-original.y,p.x-original.x)*180/Math.PI+90);
      setPreview({...original,r:(angle+360)%360});return;
    }
    const nx=original.x+p.x-x,ny=original.y+p.y-y;
    const step=snap==='grid'?5:1;
    setPreview({...original,...(snap==='rings' ? snapPosition(original,nx,ny) : {x:Math.round(nx/step)*step,y:Math.round(ny/step)*step})});
  }
  function finish(event:PointerEvent) {
    const current=drag.current;
    pointers.current.delete(event.pointerId);
    if(!pointers.current.size)pinch.current=null;
    if (!current || current.pointer!==event.pointerId) return;
    if (preview) move(preview);
    else select(current.original);
    cancel();
  }
  function setScale(value:number) {
    value=Math.max(1,Math.min(4,Math.round(value*100)/100));
    const el=panel.current;
    setZoom(value);
    if (!el) return;
    const x=(el.scrollLeft+el.clientWidth/2)/zoom, y=(el.scrollTop+el.clientHeight/2)/zoom;
    requestAnimationFrame(()=>el.scrollTo(x*value-el.clientWidth/2,y*value-el.clientHeight/2));
  }
  return <div className={style.drawing} data-expanded={expanded}>
    <div className={style.tools}>
      <select aria-label="Snap mode" value={snap} onChange={e=>setSnap(e.target.value)}>
        <option value="rings">Rings</option><option value="grid">Grid</option><option value="free">Free</option>
      </select>
      <div>
        <button aria-label="Zoom out" disabled={zoom===1} onClick={()=>setScale(zoom-0.5)}><Minus size={16}/></button>
        <output>{Math.round(zoom*100)}%</output>
        <button aria-label="Zoom in" disabled={zoom===4} onClick={()=>setScale(zoom+0.5)}><Plus size={16}/></button>
        <button title="Fit floor" aria-label="Fit floor" onClick={()=>setScale(1)}><Maximize2 size={15}/></button>
        <button ref={focus} aria-label={expanded?'Exit full screen':'Full screen'} onClick={()=>expand(!expanded)}>
          {expanded?<Shrink size={16}/>:<Fullscreen size={16}/>}</button>
      </div>
    </div>
    <div ref={panel} className={style.scroll}>
      <svg id="floor-studio-map" ref={map} viewBox={`0 0 ${canvas.w} ${canvas.h}`} width={zoom*100+'%'} height={zoom*100+'%'}
        role="group" aria-label="Seating plan" onPointerDown={pan} onPointerMove={track} onPointerUp={finish}
        onPointerCancel={cancel} onLostPointerCapture={e=>{if(pointers.current.has(e.pointerId))cancel();}}
        onKeyDown={e=>{if(e.key==='Escape')cancel();}}>
        <g className={style.architecture}>
          <circle cx={center} cy={center} r="427"/>
          <circle cx={center} cy={center} r="350"/>
          <circle cx={center} cy={center} r="272"/>
          <rect x="12" y="421" width="856" height="48" fill="var(--panel)" stroke="none"/>
          {[107,559].map(y=><path key={y} d={`M 886,${y} h102 q18,0 18,18 v188 q0,18 -18,18 h-102 Z`}/>)}
          <circle className={style.stage} cx={center} cy={center} r="94"/>
          <circle cx={center} cy={center} r="84"/>
          <path d="M445 397l4 14 13 4-13 4-4 14-4-14-13-4 13-4Z" fill="var(--accent)" stroke="none"/>
          <text x={center} y="460">STAGE</text>
          <text x="138" y="451">ENTRANCE</text>
          <text x="946" y="451">BALCONY</text>
        </g>
        {members.map(t=>{
          const first=members.find(u=>u.parent===t.parent);
          return first&&first!==t?<line key={t.id} x1={first.x} y1={first.y} x2={t.x} y2={t.y}
            stroke="var(--muted)" strokeWidth={2} strokeDasharray="5 4"/>:null;
        })}
        {[...units.filter(t=>t.id!==selected),...units.filter(t=>t.id===selected)].map(unit=><g key={unit.id} role="button" aria-disabled={disabled} tabIndex={disabled?-1:0}
          aria-label={`Table ${unit.code}, ${zones[unit.zone]}, ${unit.capacity} chairs, ${unit.assignment?'booked':unit.status}`}
          aria-pressed={selected===unit.id} className={style.target}
          onPointerDown={e=>start(e,unit)}
          onClick={e=>{if(e.detail===0 && !disabled) select(unit);}}
          onKeyDown={e=>{if((e.key==='Enter'||e.key===' ')&&!disabled){e.preventDefault();select(unit);}}}>
          <FloatingTable unit={preview?.id===unit.id?preview:unit} active={fits.has(unit.id)}
            selected={selected===unit.id||preview?.id===unit.id} invalid={!!error&&preview?.id===unit.id}/>
        </g>)}
        {units.map(t=>{
          const selectable=!!choosing&&eligibleChairTable(t,choosing);
          const assigned=seats.filter(s=>s.table===t.id);
          if(!selectable&&!assigned.length)return null;
          return <g key={t.id} transform={`translate(${t.x} ${t.y}) rotate(${t.r})`}>
            {chairLocations(t).map(s=>{
              const guest=assigned.find(a=>a.slot===s.slot)?.guest;
              if(!selectable&&!guest)return null;
              return <g key={s.slot} transform={`translate(${s.x} ${s.y}) rotate(${-t.r})`}
                className={style.socket} data-seated={!!guest} data-interactive={selectable}
                role={selectable?'button':undefined} tabIndex={selectable?0:undefined}
                aria-label={selectable?'Table '+t.code+' chair '+s.slot+(guest?' guest '+guest:''):undefined}
                onPointerDown={e=>{if(selectable)e.stopPropagation();}}
                onClick={()=>{if(selectable)pick(t.id,s.slot);}}
                onKeyDown={e=>{if(selectable&&(e.key==='Enter'||e.key===' ')){e.preventDefault();pick(t.id,s.slot);}}}>
                <circle r="5.2"/><text y="2.5" textAnchor="middle">{guest??s.slot}</text>
              </g>;
            })}
          </g>;
        })}
      </svg>
    </div>
    <div className={style.legend}>
      {error ? <strong role="status">{error}</strong> : Object.entries(zones).map(([key,name])=>
        <span key={key} data-zone={key}><i/>{name}</span>)}
    </div>
  </div>;
}
