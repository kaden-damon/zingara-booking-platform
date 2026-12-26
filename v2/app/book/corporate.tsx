import {corporateDietaryOptions} from '@/lib/corporateDietaryRequirements';
import {venues,type Venue} from '../../lib/common';
import {barOptions,barTerms,corporateTerms,occasionOptions,showPreference,type CorporateDraft,type CorporatePreference} from '../../lib/corporate-request';
import s from './book.module.css';

export function Preference({item}:{item:CorporatePreference}){
  return <div className={s.terms}>{showPreference(item).map(([k,v])=><p key={k}><strong>{k}</strong><br/>{v}</p>)}</div>;
}
export function CorporateFields({value,onChange,extras,guests,venue}:{value:CorporateDraft;onChange:(next:CorporateDraft)=>void;extras:string[];guests:number;venue:Venue}){
  function patch(change:Partial<CorporateDraft>){onChange({...value,...change});}
  return <>
    <div className={s.columns}>
      <label>Alternative Event Date<input className="field" type="date" required value={value.alternativeDate}
        onChange={e=>patch({alternativeDate:e.target.value})}/></label>
      <label>Occasion / Purpose<select className="field" value={value.occasion} required
        onChange={e=>patch({occasion:e.target.value as CorporateDraft['occasion'],otherOccasion:''})}>
        {occasionOptions.map(option=><option key={option}>{option}</option>)}
      </select></label>
    </div>
    {value.occasion==='Other'&&<label>Other Description<input className="field" required maxLength={2000}
      value={value.otherOccasion} onChange={e=>patch({otherOccasion:e.target.value})}/></label>}
    <details className={s.fold}>
      <summary>Dietary requirements</summary>
      {corporateDietaryOptions.map(({label,value:key})=><div className={s.meal} key={key}>
        <label className={s.check}><input type="checkbox" checked={Object.hasOwn(value.dietary,key)} onChange={e=>{
          const dietary={...value.dietary};
          if(e.target.checked)dietary[key]=1;
          else delete dietary[key];
          patch({dietary,other:Object.hasOwn(dietary,'Other')?value.other:''});
        }}/>{label}</label>
        {Object.hasOwn(value.dietary,key)&&<input className="field" type="number" min={1} max={guests} required aria-label={key+' quantity'}
          value={value.dietary[key]||''} onChange={e=>patch({dietary:{...value.dietary,[key]:Number(e.target.value)}})}/>}
      </div>)}
      {Object.hasOwn(value.dietary,'Other')&&<label>Other Dietary Requirement<input className="field" maxLength={2000} value={value.other} onChange={e=>patch({other:e.target.value})}/></label>}
    </details>
    <details className={s.fold}>
      <summary>Corporate Add-Ons</summary>
      {extras.map(name=><label className={s.check} key={name}><input type="checkbox" checked={value.extras.includes(name)}
        onChange={e=>patch({extras:e.target.checked?[...value.extras,name]:value.extras.filter(x=>x!==name)})}/>{name}</label>)}
    </details>
    <label>Pre-authorised Bar Tab (pp)<select className="field" value={value.bar} onChange={e=>patch({bar:e.target.value as CorporateDraft['bar']})}>
      {Object.keys(barOptions).map(option=><option key={option}>{option}</option>)}
    </select></label>
    <p className={s.subtle}>{barTerms}</p>
    <div className={s.terms}><strong>Payment &amp; Gratuity</strong>
      {corporateTerms.map(text=><p key={text}>{text}</p>)}
    </div>
    <label className={s.check}><input type="checkbox" required checked={value.location===venue}
      onChange={e=>patch({location:e.target.checked?venue:''})}/>I confirm this booking request is for: {venues[venue]}</label>
  </>;
}
