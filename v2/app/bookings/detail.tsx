'use client';
import {createContext,useContext,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {X} from 'lucide-react';
import s from './register.module.css';

type Props={
  back:string;
  children:ReactNode;
  heading:ReactNode;
  label?:string;
  id?:string;
  tabs?:string[];
  initial?:string;
};
const Selection=createContext({prefix:'',active:''});

// Keep each view mounted so a tab change preserves drafts and scroll position.
export function DetailPanel({name,children}:{name:string;children:ReactNode}){
  const {prefix,active}=useContext(Selection);
  if(!active)return <div className={s.drawerBody}>{children}</div>;
  return <div className={s.drawerBody} role="tabpanel" id={prefix+name} aria-labelledby={prefix+'tab-'+name}
    tabIndex={0} hidden={active!==name}>{children}</div>;
}

export function Detail({back,heading,children,label='Booking details',id,tabs,initial}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const prefix=useId();
  const [active,select]=useState(initial??tabs?.[0]??'');
  const router=useRouter();
  useEffect(()=>{dialog.current?.showModal()},[]);
  return <dialog className={s.drawer} ref={dialog} aria-label={label} id={id}
    onClose={()=>router.replace(back,{scroll:false})} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
    <div>
      <div className={s.drawerTitle}>
        <div>{heading}</div>
        <button className="icon" aria-label={id?'Close':'Close booking'} onClick={()=>dialog.current?.close()}><X size={16}/></button>
      </div>
      {tabs&&<div className={s.tabs} role="tablist" aria-label={label}>
        {tabs.map((name,i)=><button type="button" role="tab" key={name} id={prefix+'tab-'+name}
          aria-controls={prefix+name} aria-selected={active===name} tabIndex={active===name?0:-1}
          onClick={()=>select(name)} onKeyDown={event=>{
            const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:
              event.key==='ArrowRight'?(i+1)%tabs.length:event.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:-1;
            if(next<0)return;
            event.preventDefault();
            select(tabs[next]);
            document.getElementById(prefix+'tab-'+tabs[next])?.focus();
          }}>{name}</button>)}
      </div>}
      <Selection.Provider value={{prefix,active}}>{children}</Selection.Provider>
    </div>
  </dialog>
}
