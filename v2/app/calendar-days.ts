export function calendarDate(day:string){
  return new Date(day+'T00:00:00Z');
}
export function monthLength(month:string){
  const last=calendarDate(month+'-01');
  last.setUTCMonth(last.getUTCMonth()+1,0);
  return last.getUTCDate();
}

/** Ordered civil days for staff pickers and the public booking calendar. */
export function monthDays(month:string){
  return Array.from({length:monthLength(month)},(_,i)=>month+'-'+String(i+1).padStart(2,'0'));
}
