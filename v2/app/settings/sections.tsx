'use client';

import {useState,useSyncExternalStore,type ReactNode} from 'react';
import {ChevronDown,ListTree} from 'lucide-react';
import c from './settings.module.css';

function subscribe(notify:()=>void){
  window.addEventListener('hashchange',notify);
  return ()=>window.removeEventListener('hashchange',notify);
}
type Category={id:string;title:string;icon:ReactNode};
export function SettingsIndex({children,categories}:{children:ReactNode;categories:Category[]}){
  const [open,setOpen]=useState(false);
  const hash=useSyncExternalStore(subscribe,()=>location.hash.slice(1),()=>'');
  const current=categories.find(item=>item.id===hash)??categories[0];
  return <aside className={c.index}>
    <button className={c.jump} aria-expanded={open} aria-controls="settings-sections" type="button" onClick={()=>setOpen(!open)}>
      <ListTree size={16} aria-hidden/>{current.title}<ChevronDown size={16} aria-hidden/>
    </button>
    <div id="settings-sections" className={c.groups}>
      <nav aria-label="Settings sections">
        <p className="eyebrow">Settings</p>
        {categories.map(item=><a key={item.id} href={'#'+item.id} aria-current={item===current?'location':undefined}
          onClick={()=>setOpen(false)}>{item.icon}{item.title}</a>)}
      </nav>
      {children}
    </div>
  </aside>;
}
