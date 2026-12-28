import {DateField} from '../picker';
export function EftFields({today}:{today:string}){
  return <>
    <label>Amount received (R)<input className="field" name="amount" inputMode="decimal" required pattern="[0-9]+([.][0-9]{1,2})?" placeholder="0.00"/></label>
    <label>Date received<DateField className="field" name="received" type="date" defaultValue={today} max={today} required/></label>
    <label>Bank reference<input className="field" name="bank" required minLength={3} maxLength={120} autoComplete="off"/></label>
    <label>Evidence note<input className="field" name="note" required minLength={3} maxLength={500}/></label>
    <label><input type="checkbox" name="confirmed" required/>I confirm this EFT was received.</label>
  </>;
}
