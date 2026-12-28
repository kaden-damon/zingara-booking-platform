'use client';

import {showWording} from '../../../lib/show-wording';
import {dietaryAddonCutoffMessage} from '@/lib/dietaryAddonOrdering';
import {money} from '../../../lib/common';
import type {StaffExtraChoice} from '../../../lib/staff-sale-extras';
import s from '../../desk.module.css';
import w from '../workspace.module.css';

type Quantities=Record<string,number>;
type Props={choices:StaffExtraChoice[];value:Quantities;onChange:(next:Quantities)=>void;disabled:boolean};

export function Extras({choices,value,onChange,disabled}:Props){
  const count=Object.keys(value).length;
  const total=choices.reduce((sum,c)=>sum+c.unit*(value[c.id]??0),0);
  function toggle(id:string,selected:boolean){
    const next={...value};
    if(selected)next[id]=1;
    else delete next[id];
    onChange(next);
  }
  return <details className={w.disclosure}>
    <summary><b>Add-Ons</b>{count>0&&<span className={s.sub}> · {count} selected · {money(total)}</span>}</summary>
    <div className={s.form}>
      {choices.map(({id,name,unit,unavailable})=>{
        const selected=Object.hasOwn(value,id);
        return <div key={id} className={w.extra}>
          <label><span><input type="checkbox" aria-label={name} checked={selected} disabled={disabled||unavailable&&!selected}
            onChange={event=>toggle(id,event.target.checked)}/> {name}{unit>0&&' · '+money(unit)}</span></label>
          {selected&&<label>Quantity<input type="number" className="field" inputMode="numeric" aria-label={name+' quantity'}
            value={value[id]||''} min={1} max={10000} step={1} required disabled={disabled}
            onChange={event=>onChange({...value,[id]:Number(event.target.value)})}/></label>}
        </div>;
      })}
      {choices.some(item=>item.unavailable)&&<p className={s.sub}>{showWording(dietaryAddonCutoffMessage)}</p>}
    </div>
  </details>;
}
