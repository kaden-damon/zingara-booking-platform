'use client';
import {useEffect,useRef} from 'react';
import {useRouter} from 'next/navigation';
import {X} from 'lucide-react';
import s from './register.module.css';

type Props={
  back:string;
  children:React.ReactNode;
  heading:React.ReactNode;
  label?:string;
  id?:string;
  jumps?:{id:string;label:string}[];
};
export function Detail({back,heading,children,label='Booking details',id,jumps}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const router=useRouter();
  useEffect(()=>{dialog.current?.showModal()},[]);
  return <dialog className={s.drawer} ref={dialog} aria-label={label} id={id}
    onClose={()=>router.replace(back,{scroll:false})} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
    <div>
      <div className={s.drawerTitle}>
        <div>{heading}</div>
        <button className="icon" aria-label={id?'Close':'Close booking'} onClick={()=>dialog.current?.close()}><X size={19}/></button>
      </div>
      {jumps&&<nav className={s.jumps} aria-label="Jump to section">{jumps.map(jump=>
        <button type="button" aria-controls={jump.id} key={jump.id} onClick={()=>{
          const target=dialog.current?.querySelector<HTMLElement>('#'+jump.id);
          target?.focus({preventScroll:true});
          target?.scrollIntoView({block:'start'});
        }}>{jump.label}</button>)}</nav>}
      <div className={s.drawerBody}>{children}</div>
    </div>
  </dialog>
}
