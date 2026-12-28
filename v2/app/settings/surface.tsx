import type {ReactNode} from 'react';
import c from './settings.module.css';

// Settings with one immediate action or a short, directly editable value.
export function Surface({icon,title,status,children,action}:{icon:ReactNode;title:string;status?:ReactNode;children?:ReactNode;action?:ReactNode}){
  return <section className={c.surface}>
    <div className={c.cap}>{icon}{status}</div>
    <h2>{title}</h2>
    {children&&<div className={c.caption}>{children}</div>}
    {action&&<div className={c.action}>{action}</div>}
  </section>;
}
