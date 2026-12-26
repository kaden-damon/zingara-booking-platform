'use client';

import {useEffect,useRef} from 'react';
import Link from 'next/link';
import {Plus} from 'lucide-react';
import s from './register.module.css';

export function BookingActions({children}:{children:React.ReactNode}){
  const menu=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const dismiss=(event:Event)=>{
      if(menu.current?.open&&!menu.current.contains(event.target as Node))menu.current.open=false;
    };
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    return ()=>{
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('focusin',dismiss);
    };
  },[]);
  return <div className={s.create}>
    <Link prefetch={false} className="primary" href="/bookings/new"><Plus size={16} aria-hidden/>New booking</Link>
    <details ref={menu} onKeyDown={event=>{
      if(event.key==='Escape'&&menu.current?.open){
        menu.current.open=false;
        menu.current.querySelector('summary')?.focus();
      }
    }}>
      <summary aria-label="Other booking types" title="Other booking types"/>
      <nav aria-label="Other booking types" onClick={()=>{if(menu.current)menu.current.open=false}}>{children}</nav>
    </details>
  </div>;
}
