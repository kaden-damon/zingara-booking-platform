import {LoaderCircle} from 'lucide-react';

export default function Loading(){
  return <div role="status" className="page-state"><LoaderCircle aria-hidden size={26}/>Loading…</div>
}
