// Keep the staff notice away from personal access and recovery. Server checks
// remain authoritative for mutations even when a tab has an older view.
export function staffScreen(path:string,params:Pick<URLSearchParams,'getAll'|'get'>){
  if(['/book','/book/quotation','/book/balance','/login','/security','/terms','/communications/reviews/guest',
      '/communications/feedback/guest','/communications/reviews/published'].includes(path))return false;
  if(path==='/communications'&&params.getAll('mine').length===1&&params.get('mine')==='1'&&params.get('issues')!=='1')return false;
  return true;
}
