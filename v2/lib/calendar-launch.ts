import type {Show} from './common';

// This identifies the exact slot seen at launch. It never grants authority.
// The destination still checks venue permissions and current availability.
export function calendarSlot(show:Pick<Show,'id'|'venue'|'date'|'time'>){
  return [show.id,show.venue,show.date,show.time.replace(':','')].join('_');
}
