import {guidedTrainingModules,guidedTrainingCompany,guidedTrainingSyntheticShow,guidedTrainingVenueSettings,
  syntheticBuyoutPackage,validateStandardTrainingBooking,validateBuyoutTrainingBooking,validateCorporateTrainingBooking,
  type GuidedTrainingStep} from '@/lib/guidedTraining';
import {calculatePublicBookingPricing} from '@/lib/pricing';
import {parseCorporateConversionReview} from '@/lib/corporateConversionReview';
import {latestStaffTourVersion} from '@/lib/staffOnboarding';
import {expectInput} from './access';
import {money} from './common';

type Lesson={id:string;title:string;version:string;steps:GuidedTrainingStep[]};
const tour:Lesson={id:'welcome',title:'Getting started',version:latestStaffTourVersion+'-isolated-1',
  steps:[
    {key:'guide',controlId:'guide',instruction:'Quick Start shows the tools available to your role. Check the venue and performance before working on a booking.'},
    {key:'issues',controlId:'issues',instruction:'Open Staff issues to report a problem. Describe the steps and remove personal details from any evidence.'},
    {key:'training',controlId:'training',instruction:'Practise with fictional details. Review your training register to confirm understanding or request further training.'},
  ]};
export const lessons:Lesson[]=[tour,...guidedTrainingModules.map(m=>({id:m.id,title:m.title,version:String(m.version),steps:m.steps}))];
export const lessonFor=(id:string)=>lessons.find(l=>l.id===id);
const contact=guidedTrainingCompany.contacts[0];
const options:Record<string,string>={
  'standard-booking':'Standard','corporate-booking':'Corporate Booking',buyout:'Buyout',
  'golden-circle':'Golden Circle','royal-booths':'Private Booths','middle-ring':'Middle Ring','royal-balcony':'Royal Balcony',
  full:'Full payment',deposit:'Deposit','invoice-outstanding':'Invoice outstanding','invoice-paid':'Invoice paid',
  standard:'Standard Rate',complimentary:'Complimentary',
  [guidedTrainingCompany.id]:guidedTrainingCompany.legalName,[contact.id]:contact.firstName+' '+contact.surname,
};
const area=(lesson:Lesson)=>lesson.id==='standard-booking'?'golden-circle':'royal-booths';
type Answers=Record<string,string>;
function review(lesson:Lesson,answers:Answers){
  const corporate=lesson.id==='corporate-booking',zoneId=area(lesson),guests=Number(answers.guests);
  const payment=answers.payment;
  const quote=calculatePublicBookingPricing({settings:guidedTrainingVenueSettings,zoneId,partySize:guests,
    paymentOption:payment==='deposit'?'deposit':'full',includeGratuity:corporate,
    ...(payment==='complimentary'?{authoritativePricePerPerson:0}:{})});
  const amount=payment==='invoice-outstanding'?0:quote.amountDueNow;
  const balance=quote.total-amount;
  if(corporate){
    const common={showId:guidedTrainingSyntheticShow.id,venue:'johannesburg' as const,zoneId};
    const result=payment==='invoice-outstanding'?
      validateCorporateTrainingBooking({...common,guests,paymentBasis:payment,total:quote.total}):
      parseCorporateConversionReview({...common,pax:String(guests),ticketTotal:String(quote.total),
        paymentBasis:payment==='complimentary'||payment==='invoice-paid'||payment==='deposit'?payment:'fully-paid',
        amountPaid:String(amount),outstandingAmount:String(balance),zoneEntitlements:[{zoneId,pax:String(guests)}]});
    expectInput(result&&result.pax===guests&&Math.round(result.outstandingAmount*100)===Math.round(balance*100),
      'Check the practice booking and payment option.');
  }
  const format=(value:number)=>money(Math.round(value*100));
  return [guests+' guests',options[zoneId],options[payment],'Total '+format(quote.total),
    (payment==='invoice-paid'?'Invoiced and paid ':'Due now ')+format(amount),'Outstanding '+format(balance)].join(' · ');
}
export function prompt(lesson:Lesson,index:number,answers:Answers){
  const step=lesson.steps[index];
  const group=lesson.id==='corporate-booking';
  const details=group?{name:'Avery Daniels',company:guidedTrainingCompany.legalName,email:contact.email,phone:'+27 82 000 0000'}:
    {name:'Avery Daniels',email:'avery.daniels@example.com',phone:'+27 82 000 0000'};
  let values:string[]=[];
  let hint='';
  let label='Continue';
  let context='';
  let kind:'choice'|'text'|'details'|'check'|'action'='action';
  if(lesson.id==='welcome'){
    if(index===lesson.steps.length-1)label='Finish introduction';
  }else switch(step.key){
    case 'create':label='+ '+guidedTrainingSyntheticShow.label;break;
    case 'type':kind='choice';values=guidedTrainingModules.map(m=>m.id);hint=options[lesson.id];break;
    case 'zone':kind='choice';values=['golden-circle','middle-ring','royal-booths','royal-balcony'];hint=options[area(lesson)];break;
    case 'guests':kind='text';hint=step.validValues![0];break;
    case 'details':kind='details';hint=Object.values(details).join(' · ');break;
    case 'details-open':label=group?'Company Details':'Guest Details';break;
    case 'zone-confirm':label='Confirm '+options[area(lesson)];break;
    case 'payment':{
      if(answers.rate==='complimentary'){label='Review complimentary booking';context='Complimentary · '+money(0);break;}
      kind='choice';values=step.prepare!.validValues!;hint=values.map(v=>options[v]).join(' or ');
      context=options[answers.zone]+' · '+answers.guests+' guests';label='Review booking';break;
    }
    case 'company':case 'contact':case 'rate':
      kind='choice';values=step.validValues!;hint=values.map(v=>options[v]).join(' or ');break;
    case 'package':label=syntheticBuyoutPackage.displayName;break;
    case 'review':case 'terms':case 'confirm':{
      if(step.key==='terms')kind='check';
      if(step.key==='confirm')label='Complete exercise';
      if(step.key==='review')label='Review Buyout';
      if(lesson.id==='buyout'){
        const result=validateBuyoutTrainingBooking(Number(answers.guests));
        expectInput(!result.error,'Check the expected guest count.');
        context=syntheticBuyoutPackage.displayName+' · '+answers.guests+' guests · '+money(Math.round(result.commercials.totalAmount*100));
      }else context=review(lesson,answers);
      break;
    }
  }
  return {id:step.controlId,key:step.key,instruction:step.prepare&&answers.rate!=='complimentary'?
    step.prepare.instruction+' '+step.instruction:step.instruction,kind,label,context,
    choices:values.map(v=>({value:v,label:options[v]})),hint:hint||step.instruction,
    example:kind==='details'?details:undefined};
}

// Accept only the expected control at the current versioned step. Never
// retain entered contact details or issue a booking, ticket or communication.
export function answer(lesson:Lesson,index:number,answers:Answers,control:unknown,input:unknown){
  const q=prompt(lesson,index,answers);
  expectInput(q.id===control,'Return to the current exercise step.',409);
  const fail='Check this step and use Show me for an example.';
  if(q.kind==='details'){
    expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Use the supplied training contact.');
    const fields=input as Answers;
    const example=q.example!;
    expectInput(Object.keys(fields).length===Object.keys(example).length&&Object.entries(example).every(([k,v])=>
      typeof fields[k]==='string'&&(k==='phone'?fields[k].replaceAll(' ','')===v.replaceAll(' ',''):fields[k].trim()===v)),fail);
    if(lesson.id==='standard-booking'){
      const errors=validateStandardTrainingBooking({name:fields.name,email:fields.email,phone:fields.phone,guests:Number(answers.guests)});
      expectInput(!Object.keys(errors).length,fail);
    }
    return 'valid';
  }
  expectInput(typeof input==='string',fail);
  if(q.kind==='choice'){
    expectInput(q.choices.some(c=>c.value===input)&&
      (q.key!=='type'||input===lesson.id)&&(q.key!=='zone'||input===area(lesson)),fail);
    return input;
  }
  if(q.kind==='text'){
    expectInput(input===q.hint,fail);
    if(lesson.id==='buyout')expectInput(!validateBuyoutTrainingBooking(Number(input)).error,fail);
    return input;
  }
  expectInput(input===(q.kind==='check'?'checked':'continue'),fail);
  return q.key==='payment'&&answers.rate==='complimentary'?'complimentary':input;
}
