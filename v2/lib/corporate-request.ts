import {getCorporateDietarySummary} from '@/lib/corporateDietaryRequirements';
import {money,showDate,venues,type Venue} from './common';

export const corporateTerms=[
  'Full payment is required upfront to confirm the booking.',
  'A quote will be issued after submission.',
  'Once the quote is accepted an invoice will be generated.',
  'Bookings remain subject to availability.',
  'Proof of payment is required to secure the reservation.',
  'Any applicable 12.5% gratuity will be itemised in your quote. Additional drinks and gratuity on drinks are payable on the night unless included in your agreed booking.',
];
export const barTerms='The selected amount is pre-authorised during checkout and used as your upfront bar tab. Any additional spend is payable on the evening.';
export const barOptions={'No Bar Tab':0,'R500 pp':50000,'R1,000 pp':100000,'R2,000 pp':200000,'Open Tab pp':null};
export const occasionOptions=[
  'Year-End Function','Client Entertainment','Team Celebration','Birthday','Product Launch','Corporate Hospitality','Other',
] as const;
export type CorporateDraft={
  location:Venue|'';
  alternativeDate:string;
  occasion:typeof occasionOptions[number];
  otherOccasion:string;
  dietary:Record<string,number>;
  other:string;
  extras:string[];
  bar:keyof typeof barOptions;
};
export type CorporatePreference=CorporateDraft & {location:Venue;barTotal:number|null};
export function blankCorporate(location:Venue|''='',alternativeDate=''):CorporateDraft{
  return {location,alternativeDate,occasion:'Year-End Function',otherOccasion:'',dietary:{},other:'',extras:[],bar:'No Bar Tab'};
}
export function showPreference(item:CorporatePreference){
  const requirements=getCorporateDietarySummary({dietaryRequirements:Object.keys(item.dietary),dietaryQuantities:item.dietary});
  return [
    ['Location Acknowledgement',venues[item.location]],
    ...(item.alternativeDate?[['Alternative Event Date',showDate(item.alternativeDate)]]:[]),
    ...(item.occasion?[['Occasion / Purpose',item.occasion]]:[]),
    ...(item.occasion==='Other'&&item.otherOccasion?[['Other Description',item.otherOccasion]]:[]),
    ['Pre-authorised Bar Tab (pp)',item.bar+(item.barTotal?' · '+money(item.barTotal)+' total':'')],
    ...(requirements?[['Dietary requirements',requirements+(item.other?' · '+item.other:'')]]:[]),
    ...(item.extras.length?[['Corporate Add-Ons',item.extras.join(', ')]]:[]),
  ];
}
