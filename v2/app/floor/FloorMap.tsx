'use client';
import { memo, useRef, useState, type PointerEvent } from 'react';
import { Maximize2, Minus, Plus, Magnet } from 'lucide-react';
import { zones } from '../../lib/common';
import { canvas, center, snapPosition, placementError, type Unit } from '../../lib/floor-model';
import style from './floor.module.css';

const FloatingTable = memo(function FloatingTable({unit,selected,active,invalid}:{
  unit: Unit; selected:boolean; active:boolean; invalid:boolean;
}) {
  const {x,y,r,capacity,zone,code} = unit;
  const large = zone==='royal-booths' || zone==='royal-balcony' || capacity>6;
  const booked = !!(unit.assignment || unit.locked);
  return <g transform={`translate(${x} ${y})`}
    className={style.unit} data-zone={zone} data-selected={selected} data-fit={active}
    data-booked={booked} data-blocked={!booked && (!unit.max||unit.status!=='available')}
    data-error={invalid}>
    {selected && <circle r="36" className={style.halo}/>}
    <g transform={`rotate(${r})`}>
      {Array.from({length:capacity},(_,i)=>{
        const angle = (i/Math.max(capacity,1))*Math.PI*2-Math.PI/2;
        const side = Math.ceil(capacity/2);
        const count = i<side ? side : capacity-side;
        return <circle key={i} className={style.chair} r="4.2"
          cx={large ? ((i%side+0.5)/count-0.5)*49 : Math.cos(angle)*26}
          cy={large ? (i<side ? -22 : 22) : Math.sin(angle)*26}/>;
      })}
      {large ? <rect className={style.wood} x="-24" y="-15" rx={zone==='royal-booths'?9:4} width="48" height="30"/>
        : <circle className={style.wood} r="19"/>}
    </g>
    <text y="5" textAnchor="middle">{code}</text>
    {unit.note && <circle r="5" cx="23" cy="-24" fill="var(--accent)" stroke="var(--bg)"/>}
    {booked && <path d="M-7,10 H7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>}
    <circle r="32" fill="transparent"/>
  </g>;
});

export function FloorMap({units,selected,fits,select,move,disabled}:{
  units:Unit[]; selected:number|null; fits:Set<number>; select:(t:Unit)=>void;
  move:(t:Unit)=>void; disabled:boolean;
}) {
  const [snap,setSnap] = useState(true);
  const [zoom,setZoom] = useState(1);
  const [preview,setPreview] = useState<Unit|null>(null);
  const drag = useRef<{original:Unit; x:number; y:number; pointer:number}|null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const map = useRef<SVGSVGElement>(null);
  const error = preview ? placementError(preview,units) : '';

  function point(e:PointerEvent) {
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(map.current!.getScreenCTM()!.inverse());
  }
  function start(event:PointerEvent<SVGGElement>,unit:Unit) {
    if (disabled || event.button!==0 || !event.isPrimary) return;
    const p=point(event);
    drag.current={original:unit,x:p.x,y:p.y,pointer:event.pointerId};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function cancel() {
    drag.current=null;
    setPreview(null);
  }
  function track(event:PointerEvent) {
    const current=drag.current;
    if (!current || current.pointer!==event.pointerId) return;
    const {original,x,y}=current;
    const p=point(event);
    if (Math.hypot(p.x-x,p.y-y)<4) {setPreview(null);return;}
    const nx=original.x+p.x-x,ny=original.y+p.y-y;
    setPreview({...original,...(snap ? snapPosition(original,nx,ny) : {x:Math.round(nx),y:Math.round(ny)})});
  }
  function finish(event:PointerEvent) {
    const current=drag.current;
    if (!current || current.pointer!==event.pointerId) return;
    if (preview) move(preview);
    else select(current.original);
    cancel();
  }
  function setScale(value:number) {
    const el=panel.current;
    setZoom(value);
    if (!el) return;
    const x=(el.scrollLeft+el.clientWidth/2)/zoom, y=(el.scrollTop+el.clientHeight/2)/zoom;
    requestAnimationFrame(()=>el.scrollTo(x*value-el.clientWidth/2,y*value-el.clientHeight/2));
  }
  return <div className={style.drawing}>
    <div className={style.tools}>
      <button aria-pressed={snap} title="Snap to rings" onClick={()=>setSnap(!snap)}><Magnet size={16}/> Snap</button>
      <div>
        <button aria-label="Zoom out" disabled={zoom===1} onClick={()=>setScale(zoom-0.5)}><Minus size={16}/></button>
        <output>{zoom*100}%</output>
        <button aria-label="Zoom in" disabled={zoom===4} onClick={()=>setScale(zoom+0.5)}><Plus size={16}/></button>
        <button title="Fit floor" aria-label="Fit floor" onClick={()=>setScale(1)}><Maximize2 size={15}/></button>
      </div>
    </div>
    <div ref={panel} className={style.scroll}>
      <svg ref={map} viewBox={`0 0 ${canvas.w} ${canvas.h}`} width={zoom*100+'%'} height={zoom*100+'%'}
        role="group" aria-label="Seating plan" onPointerMove={track} onPointerUp={finish}
        onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={e=>{if(e.key==='Escape')cancel();}}>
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
        {units.map(unit=><g key={unit.id} role="button" aria-disabled={disabled} tabIndex={disabled?-1:0}
          aria-label={`Table ${unit.code}, ${zones[unit.zone]}, ${unit.capacity} chairs, ${unit.assignment?'booked':unit.status}`}
          aria-pressed={selected===unit.id} className={style.target}
          onPointerDown={e=>start(e,unit)}
          onClick={e=>{if(e.detail===0 && !disabled) select(unit);}}
          onKeyDown={e=>{if((e.key==='Enter'||e.key===' ')&&!disabled){e.preventDefault();select(unit);}}}>
          <FloatingTable unit={preview?.id===unit.id?preview:unit} active={fits.has(unit.id)}
            selected={selected===unit.id||preview?.id===unit.id} invalid={!!error&&preview?.id===unit.id}/>
        </g>)}
      </svg>
    </div>
    <div className={style.legend}>
      {error ? <strong role="status">{error}</strong> : Object.entries(zones).map(([key,name])=>
        <span key={key} data-zone={key}><i/>{name}</span>)}
    </div>
  </div>;
}
