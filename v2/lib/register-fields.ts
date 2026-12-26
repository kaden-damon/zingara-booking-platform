export const contactLabels = {
  name: 'Booked by',
  email: 'Email address',
  phone: 'Mobile number',
  attending: 'Attending guest',
  requests: 'Dietary needs and other requests',
  notes: 'Operational notes',
};
export type ContactKey = keyof typeof contactLabels;
export type BookingContact = Record<ContactKey,string>;
export type ContactSnapshot = {ref:string; revision:string; values:BookingContact};
export const contactKeys=Object.keys(contactLabels) as ContactKey[];
export const changesBetween=(before:BookingContact,after:BookingContact)=>
  contactKeys.filter(key=>before[key]!==after[key]).map(key=>({key,before:before[key],after:after[key]}));
