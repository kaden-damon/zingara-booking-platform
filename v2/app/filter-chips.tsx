import Link from 'next/link';
import {X} from 'lucide-react';
import {showDate} from '../lib/common';

type Values=Record<string,string|undefined>;
type Props={path:string;params:URLSearchParams;labels:Values;values?:Values;skip?:string[]};

export function FilterChips({path,params,labels,values,skip=[]}:Props){
  const keys=Object.keys(labels).filter(key=>labels[key]&&params.get(key)&&!skip.includes(key));
  if(!keys.length)return null;
  return <nav className="active-filters" aria-label="Active filters">
    {keys.map(key=>{
      const next=new URLSearchParams(params);
      next.delete(key);
      const value=values?.[key]??params.get(key);
      const text=labels[key]+(value?' · '+value:'');
      return <Link key={key} aria-label={'Remove filter '+text} href={next.size?path+'?'+next:path} prefetch={false}>
        <span>{text}</span><X size={14} aria-hidden/>
      </Link>;
    })}
  </nav>;
}

// Register filters also preserve unnamed context, such as the active directory tab.
export function ActiveFilters({path,filters,names,display={},defaults={}}:{
  path:string;filters:Values;names:Values;display?:Values;defaults?:Values
}){
  const params=new URLSearchParams(),values={...display},skip=[];
  for(const [key,value] of Object.entries(filters)){
    if(!value||key==='page'||key==='selected')continue;
    params.set(key,value);
    if(defaults[key]===value)skip.push(key);
    if((key.endsWith('From')||key.endsWith('To'))&&!Number.isNaN(Date.parse(value+'T00:00:00Z')))values[key]??=showDate(value);
  }
  return <FilterChips path={path} params={params} labels={names} values={values} skip={skip}/>;
}
