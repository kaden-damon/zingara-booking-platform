import Link from 'next/link';
import {ChevronFirst,ChevronLast,ChevronLeft,ChevronRight} from 'lucide-react';
import c from './pagination.module.css';

type Props={label:string;page:number;pages:number;total:number;href:(page:number)=>string};

// Server-render the current window only. Retain each list's scoped URL and
// page boundaries so existing staff links still open the expected record.
export function Pagination({label,page,pages,total,href}:Props){
  if(pages<=1)return null;
  const start=Math.max(1,Math.min(page-1,pages-2));
  const number=(n:number)=>n.toLocaleString('en-ZA');
  function step(n:number,name:string,Icon:typeof ChevronLeft,edge=false){
    const blocked=n<1||n>pages||n===page;
    const props={'aria-label':name,className:edge?c.edge:undefined};
    return blocked?<button type="button" {...props} disabled><Icon aria-hidden/></button>:
      <Link {...props} href={href(n)} prefetch={false}><Icon aria-hidden/></Link>;
  }
  return <nav className={c.pager} aria-label={label}>
    <span>{number(total)} results · Page {number(page)} of {number(pages)}</span>
    <div>
      {step(1,'First page',ChevronFirst,true)}
      {step(page-1,'Previous page',ChevronLeft)}
      {Array.from({length:Math.min(pages,3)},(_,i)=>start+i).map(n=>n===page?
        <span key={n} aria-current="page" aria-label={'Page '+n}>{n}</span>:
        <Link key={n} href={href(n)} aria-label={'Page '+n} prefetch={false}>{n}</Link>)}
      {step(page+1,'Next page',ChevronRight)}
      {step(pages,'Last page',ChevronLast,true)}
    </div>
  </nav>;
}
