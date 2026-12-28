export const issuedTicketCode=/^Z2-[\w-]{32}$/;
export const importedTicketCode=/^ZNG-[A-HJ-NP-Z2-9]{6}-\d{2}(?:R[A-Z0-9]+)?$/;
export type Venue = 'cape-town' | 'johannesburg';
// Routing acknowledgements and formal documents use the long city name.
export const formalVenues = { 'cape-town': 'Cape Town', johannesburg: 'Johannesburg' } as const;
export const venues = { ...formalVenues, johannesburg: 'Joburg' } as const;
export const zones = { 'golden-circle': 'Golden Circle', 'middle-ring': 'Middle Ring', 'royal-booths': 'Private Booths', 'royal-balcony': 'Royal Balcony' } as const;
export type Zone = keyof typeof zones;
export type Show = {id:number, venue:Venue, date:string, time:string, status:string, buyout:number};
export type Offer = {zone:Zone, name:string, remaining:number, price:number, min:number, max:number, open:boolean};
export type Performance = Show & {eligible?:boolean, bookable:boolean, fullOnly:boolean, twoLimit:boolean, offers:Offer[]};
export type Actor = {id:string, role:'owner'|'reviewer', name:string};
const formatter = new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2});
export function money(cents:number) {return formatter.format(cents/100)}
export function showDate(day:string) {
  return new Date(day+'T12:00:00+02:00').toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg',weekday:'short',day:'numeric',month:'short',year:'numeric'})
}
