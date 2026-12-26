'use client';

import {useState,type ReactNode} from 'react';
import {ChevronDown,ListTree} from 'lucide-react';
import c from './settings.module.css';

export function SettingsIndex({children}:{children:ReactNode}){
  const [open,setOpen]=useState(false);
  return <aside className={c.index}>
    <button className={c.jump} aria-expanded={open} aria-controls="settings-sections" type="button" onClick={()=>setOpen(!open)}>
      <ListTree size={17} aria-hidden/>Settings &amp; booking tools<ChevronDown size={16} aria-hidden/>
    </button>
    <div id="settings-sections" className={c.groups}>{children}</div>
  </aside>;
}
