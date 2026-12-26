import type {Actor} from '../../lib/common';
import {accountVenues} from '../../lib/accounts';
import {canStaff} from '../../lib/staff';
import {SectionNav} from '../section-nav';

export function FinanceNav({user,reference}:{user:Actor;reference?:string}){
  const items=[
    ...(reference?[{href:'/payments?ref='+encodeURIComponent(reference),label:'Booking payments',active:true}]:[]),
    ...(canStaff(user,'bookings:reconcile')?[{href:'/payments/reconciliation',label:'Reconciliation'}]:[]),
    ...(accountVenues(user).length?[{href:'/payments/accounts',label:'Accounts'}]:[]),
    ...(user.role==='owner'?[{href:'/payments/reviews',label:'Cancellation reviews'}]:[]),
    ...(canStaff(user,'analytics:read')?[{href:'/reports/financial',label:'Box Office financials'}]:[]),
  ];
  return items.length>1?<SectionNav label="Finance" items={items}/>:null;
}
