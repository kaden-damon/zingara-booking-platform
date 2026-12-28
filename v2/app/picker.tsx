'use client';

import {useId,useLayoutEffect,useRef,useState,type ComponentPropsWithoutRef,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Check,ChevronLeft,ChevronRight,X} from 'lucide-react';
import dates from './book/availability.module.css';
import {AvailabilityMark,AvailabilityLegend} from './book/availability';
import {CalendarGrid} from './calendar-grid';
import {calendarDate,monthLength} from './calendar-days';
import c from './picker.module.css';

type Kind='date'|'month'|'datetime-local'|'show';
type Source=HTMLInputElement|HTMLSelectElement;
type Option={value:string;label:string};
const monthNames=['January','February','March','April','May','June','July','August','September','October','November','December'];
const two=(n:number)=>String(n).padStart(2,'0');
function today(){
  // Keep civil dates and local time independent of the device's time zone.
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Johannesburg'}).format(new Date());
}
function shift(day:string,months:number){
  const d=calendarDate(day.slice(0,7)+'-01');
  d.setUTCMonth(d.getUTCMonth()+months);
  if(d.getUTCFullYear()<1||d.getUTCFullYear()>9999)return day;
  const month=d.toISOString().slice(0,7);
  return month+'-'+two(Math.min(Number(day.slice(-2)),monthLength(month)));
}
function write(field:Source,value:string){
  if(field instanceof HTMLSelectElement){
    field.value=value;
    field.dispatchEvent(new Event('change',{bubbles:true}));
  }else{
    // Notify controlled React inputs and enclosing forms just like typing.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
}
function indexShows(field:HTMLSelectElement){
  const dates=new Map<string,Option[]>(),other:Option[]=[];
  for(const option of field.options){
    if(option.disabled)continue;
    const item={value:option.value,label:option.label};
    const day=option.dataset.day;
    if(!day||!/^\d{4}-\d{2}-\d{2}$/.test(day)){other.push(item);continue}
    if(!dates.has(day))dates.set(day,[]);
    dates.get(day)!.push(item);
  }
  const days=[...dates.keys()].sort();
  return {dates,other,days,months:[...new Set(days.map(day=>day.slice(0,7)))]};
}
function Picker({id,field,kind,close}:{id:string;field:Source;kind:Kind;close:()=>void}){
  const panel=useRef<HTMLDialogElement>(null),focusDay=useRef(false);
  const [now]=useState(today);
  const [shows]=useState(()=>field instanceof HTMLSelectElement?indexShows(field):null);
  const monthOnly=kind==='month',timed=kind==='datetime-local';
  const min=field.getAttribute('min')?.slice(0,10)??'',max=field.getAttribute('max')?.slice(0,10)??'';
  const selected=field instanceof HTMLSelectElement?field.selectedOptions[0]?.dataset.day:field.value.slice(0,10);
  const current=selected&&!selected.startsWith('0000')&&
    (selected.length===7||(Number(selected.slice(-2))>=1&&Number(selected.slice(-2))<=monthLength(selected.slice(0,7))))&&
    /^\d{4}-(0[1-9]|1[012])(-\d{2})?$/.test(selected)?selected:'';
  const [cursor,point]=useState(()=>{
    if(shows)return current||shows.days.find(day=>day>=now)||shows.days.at(-1)||now;
    const day=current||now;
    const bounded=min&&day<min?min:max&&day>max?max:day;
    return bounded.length===7?bounded+'-01':bounded;
  });
  const [picked,pick]=useState(current);
  const [time,setTime]=useState(()=>timed?field.value.slice(11,16):'');
  const [years,showYears]=useState(false),[months,showMonths]=useState(monthOnly);
  const [decade,setDecade]=useState(()=>Math.floor(Number(cursor.slice(0,4))/12)*12);
  const month=cursor.slice(0,7),year=month.slice(0,4);
  const title=monthNames[Number(month.slice(-2))-1]+' '+year;
  const available=(day:string)=>shows?shows.dates.has(day):(!min||day>=min)&&(!max||day<=max);
  const allowedMonth=(m:string)=>shows?shows.months.includes(m):(!min||m>=min.slice(0,7))&&(!max||m<=max.slice(0,7));
  const allowedYear=(y:string)=>shows?shows.months.some(m=>m.startsWith(y)):(!min||y>=min.slice(0,4))&&(!max||y<=max.slice(0,4));
  const options=shows?.dates.get(picked);
  const transfer=shows&&field.dataset.guestTransfer==='true';
  const hint=kind==='show'?'Choose a show':timed?'Date and time · SAST':monthOnly?'Choose a month':'Choose a date';
  useLayoutEffect(()=>{
    const box=panel.current!;
    box.showModal();
    function place(){
      const anchor=field.getBoundingClientRect(),bounds=box.getBoundingClientRect();
      const vw=document.documentElement.clientWidth,vh=window.innerHeight;
      const left=vw<520?(vw-bounds.width)/2:anchor.left;
      const top=vw<520?(vh-bounds.height)/2:anchor.bottom+bounds.height+14<=vh?anchor.bottom+6:anchor.top-bounds.height-6;
      box.style.left=Math.max(8,Math.min(left,vw-bounds.width-8))+'px';
      box.style.top=Math.max(8,Math.min(top,vh-bounds.height-8))+'px';
    }
    place();
    const observer=new ResizeObserver(place);observer.observe(box);
    window.addEventListener('resize',place);
    box.querySelector<HTMLElement>('[data-cursor=true]')?.focus({preventScroll:true});
    return ()=>{
      window.removeEventListener('resize',place);observer.disconnect();box.close();
      if(field.isConnected&&!field.disabled)field.focus({preventScroll:true});
    };
  },[field]);
  useLayoutEffect(()=>{
    if(focusDay.current){
      panel.current?.querySelector<HTMLElement>('[data-cursor=true]')?.focus();
      focusDay.current=false;
    }
  },[cursor,months,years]);
  function commit(value:string){
    if(!field.disabled)write(field,value);
    close();
  }
  function choose(day:string){
    if(!available(day))return;
    if(timed||shows){
      pick(day);point(day);
      requestAnimationFrame(()=>panel.current?.querySelector<HTMLElement>(shows?'[data-choice]':'input')?.focus());
    }else commit(day);
  }
  function step(n:number){
    if(!shows)return shift(cursor,n);
    const next=shows.months[shows.months.indexOf(month)+n];
    return shows.days.find(d=>d.startsWith(next))??cursor;
  }
  function move(n:number){
    if(years)setDecade(decade+12*n);
    else if(months)point(shift(cursor,12*n));
    else point(step(n));
  }
  function canMove(n:number){
    if(years)return n<0?decade>0:decade+12<=9999;
    if(months){
      const y=Number(year)+n;
      if(y<1||y>9999)return false;
      return shows?shows.months.some(m=>n<0?Number(m.slice(0,4))<=y:Number(m.slice(0,4))>=y):allowedYear(String(y).padStart(4,'0'));
    }
    const next=step(n);return next!==cursor&&allowedMonth(next.slice(0,7));
  }
  function keys(event:KeyboardEvent){
    const delta:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-calendarDate(cursor).getUTCDay(),End:6-calendarDate(cursor).getUTCDay()};
    let next:string;
    if(event.key==='PageDown'||event.key==='PageUp'){
      const jump=event.key==='PageDown'?1:-1;
      next=event.shiftKey?shift(cursor,12*jump):step(jump);
    }else if(Object.hasOwn(delta,event.key)){
      const date=calendarDate(cursor);
      date.setUTCDate(date.getUTCDate()+delta[event.key]);
      next=date.toISOString().slice(0,10);
    }else return;
    event.preventDefault();
    if(next!==cursor&&/^\d{4}-/.test(next)&&!next.startsWith('0000')&&allowedMonth(next.slice(0,7))){
      focusDay.current=true;point(next);
    }
  }
  const cycle=years?'years':months?'year':'month';
  return <dialog id={id} className={c.popup} ref={panel} aria-label={hint}
    onCancel={event=>{event.preventDefault();event.stopPropagation();close()}}
    onKeyDown={e=>e.stopPropagation()}
    onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)close()}}>
    <div className={c.inside}>
      <div className={c.head}><strong>{hint}</strong><button type="button" aria-label="Close calendar" onClick={close}><X size={16}/></button></div>
      <div className={c.nav}>
        <button type="button" aria-label={'Previous '+cycle} disabled={!canMove(-1)} onClick={()=>move(-1)}><ChevronLeft size={16}/></button>
        {years?<strong aria-live="polite">{Math.max(1,decade)} – {Math.min(9999,decade+11)}</strong>:
          <div aria-live="polite">
            {!months&&<button type="button" onClick={()=>showMonths(true)}>{monthNames[Number(month.slice(-2))-1]}</button>}
            <button type="button" onClick={()=>{setDecade(Math.floor(Number(year)/12)*12);showYears(true)}}>{year}</button>
          </div>}
        <button type="button" aria-label={'Next '+cycle} disabled={!canMove(1)} onClick={()=>move(1)}><ChevronRight size={16}/></button>
      </div>
      {years?<div className={c.options}>{Array.from({length:12},(_,i)=>{
        const y=String(decade+i).padStart(4,'0');
        return <button type="button" key={y} disabled={+y<1||+y>9999||!allowedYear(y)} aria-pressed={y===year} onClick={()=>{
          point(y+cursor.slice(4,7)+'-01');showYears(false);showMonths(true);
        }}>{y}</button>;
      })}</div>:months?<div className={c.options}>{monthNames.map((label,i)=>{
        const m=year+'-'+two(i+1);
        return <button type="button" key={m} aria-label={label+' '+year} disabled={!allowedMonth(m)}
          aria-pressed={month===m} data-cursor={month===m} aria-current={now.startsWith(m)?'date':undefined}
          onClick={()=>{if(monthOnly)return commit(m);point(shows?.days.find(d=>d.startsWith(m))??m+'-01');showMonths(false);focusDay.current=true}}>
          {label.slice(0,3)}
        </button>;
      })}</div>:<div className={transfer?c.grid+' '+dates.calendar:c.grid} role="group" data-transfer={!!transfer} aria-label={title} onKeyDown={keys}>
        <CalendarGrid month={month}>{(day,i)=>{
          const ok=available(day);
          return <button type="button" key={day} tabIndex={cursor===day?0:-1} data-cursor={cursor===day}
            aria-label={i+1+' '+title+(transfer?(ok?', Available':', Unavailable'):'')} aria-pressed={day===picked} aria-disabled={!ok} aria-current={day===now?'date':undefined}
            data-show={!!shows&&ok} data-scheduled={transfer?ok:undefined} onClick={()=>choose(day)}>
              {i+1}{transfer&&ok&&<AvailabilityMark state="available"/>}
            </button>;
        }}</CalendarGrid>
      </div>}
      {transfer&&!months&&!years&&<AvailabilityLegend/>}
      {!!shows&&!months&&!years&&<div className={c.choices} aria-live="polite">
        {options&&picked.startsWith(month)?options.map(o=><button key={o.value} type="button" data-choice=""
          aria-pressed={field.value===o.value} onClick={()=>commit(o.value)}>{o.label}{field.value===o.value&&<Check size={15}/>}</button>):
          <small>{shows.days.length?'Select a marked date to choose a show.':'No matching shows'}</small>}
      </div>}
      {timed&&<div className={c.time}>
        <label>Time · SAST<input aria-label="Time in SAST" className="field" placeholder="HH:mm" maxLength={5}
          value={time} onChange={e=>setTime(e.target.value.replace(/^(\d{2})(\d{2})$/,'$1:$2'))}/></label>
        <button className="primary" type="button" disabled={!available(picked)||!picked||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)}
          onClick={()=>commit(picked+'T'+time)}>Apply</button>
      </div>}
      <div className={c.end}>
        {shows?shows.other.map(o=><button type="button" key={o.value} onClick={()=>commit(o.value)}>{o.label}</button>):
          !field.required&&<button type="button" onClick={()=>commit('')}>Clear</button>}
        <button type="button" disabled={!available(monthOnly?now.slice(0,7):now)}
          onClick={()=>{showYears(false);showMonths(monthOnly);point(now);choose(monthOnly?now.slice(0,7):now)}}>{monthOnly?'This month':'Today'}</button>
      </div>
    </div>
  </dialog>;
}

function usePicker(kind:Kind){
  const id=useId();
  const [field,set]=useState<Source|null>(null);
  // Open on the completed click only. Mounting a top-layer dialog on touch
  // down retargets the subsequent tap to its own backdrop.
  function open(source:Source){if(!source.disabled)set(source)}
  return {id:field?id:undefined,open,expanded:!!field,dialog:field&&createPortal(<Picker id={id} kind={kind} field={field} close={()=>set(null)}/>,document.body)};
}

type InputProps=ComponentPropsWithoutRef<'input'>&{type:'date'|'month'|'datetime-local'};
export function DateField({type,onChange,className,...props}:InputProps){
  const {id,open,expanded,dialog}=usePicker(type);
  const input=useRef<HTMLInputElement>(null);
  const format=type==='date'?'YYYY-MM-DD':type==='month'?'YYYY-MM':'YYYY-MM-DDTHH:mm';
  function validate(node:HTMLInputElement){
    const value=node.value;
    const pattern=type==='month'?/^\d{4}-\d\d$/:type==='date'?/^\d{4}-\d\d-\d\d$/:/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/;
    const iso=type==='month'?value+'-01':value.slice(0,10);
    const valid=pattern.test(value)&&!value.startsWith('0000')&&Number.isFinite(+calendarDate(iso))&&calendarDate(iso).toISOString().startsWith(iso);
    node.setCustomValidity(!value?'':!valid?'Enter a valid date in the format '+format+'.':
      props.min&&value<String(props.min)?'Choose '+props.min+' or later.':props.max&&value>String(props.max)?'Choose '+props.max+' or earlier.':'');
  }
  useLayoutEffect(()=>{
    const node=input.current;
    if(!node)return;
    validate(node);
    const form=node.form;
    const reset=()=>queueMicrotask(()=>validate(node));
    form?.addEventListener('reset',reset);
    return ()=>form?.removeEventListener('reset',reset);
  });
  return <><input {...props} type="text" autoComplete="off" placeholder={format} ref={input} className={(className??'')+' '+c.field}
    role="combobox" aria-controls={id} aria-haspopup="dialog" aria-expanded={expanded} onChange={e=>{validate(e.currentTarget);onChange?.(e)}}
    onPointerDown={e=>{if(e.pointerType==='touch')e.preventDefault()}}
    onClick={e=>open(e.currentTarget)} onKeyDown={e=>{
      if(e.key==='ArrowDown'||e.key===' '||e.key==='Enter'){e.preventDefault();open(e.currentTarget)}
    }}/>{dialog}</>;
}

export function ShowField({className,...props}:ComponentPropsWithoutRef<'select'>){
  const {id,open,expanded,dialog}=usePicker('show');
  return <><select {...props} role="combobox" className={(className??'')+' '+c.show}
    aria-controls={id} aria-haspopup="dialog" aria-expanded={expanded}
    onPointerDown={e=>{if(e.pointerType==='touch')e.preventDefault()}}
    onMouseDown={e=>{if(e.button===0)e.preventDefault()}}
    onClick={e=>{e.preventDefault();open(e.currentTarget)}}
    onKeyDown={e=>{
      if(e.key==='Tab'||e.key==='Escape'||e.key==='Shift'||e.key==='Alt'||e.metaKey||e.ctrlKey)return;
      e.preventDefault();open(e.currentTarget);
    }}/>{dialog}</>;
}
