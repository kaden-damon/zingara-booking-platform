import {registerPromoOptions} from '../../lib/register-promo';
import type {Actor} from '../../lib/common';

export function PromoFilter({actor,selected}:{actor:Actor;selected?:string}){
  const codes=registerPromoOptions(actor);
  const missing=selected&&!['all','none','unknown'].includes(selected)&&!codes.includes(selected);
  return <select name="promo" className="field" aria-label="Promo Code" defaultValue={selected==='all'?'':selected??''}>
    <option value="">All Promo Codes</option>
    <option value="none">No Promo Code</option>
    <option value="unknown">Promo history unavailable</option>
    {missing&&<option value={selected}>No matching code</option>}
    {codes.map(code=><option key={code} value={code}>{code}</option>)}
  </select>
}
