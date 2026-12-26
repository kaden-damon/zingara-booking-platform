'use client';
import {useEffect,useRef} from 'react';
import {useRouter} from 'next/navigation';
import {X} from 'lucide-react';
import s from './register.module.css';
export function Detail({back,children}:{back:string;children:React.ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null);
  const router=useRouter();
  useEffect(()=>{dialog.current?.showModal()},[]);
  return <dialog className={s.drawer} ref={dialog} aria-label="Booking details"
    onClose={()=>router.replace(back,{scroll:false})} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
    <div><button className="icon" aria-label="Close booking" onClick={()=>dialog.current?.close()}><X size={19}/></button>{children}</div>
  </dialog>
}
