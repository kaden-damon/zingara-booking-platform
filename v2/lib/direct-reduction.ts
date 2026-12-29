import {previewGuestReduction,type GuestReductionBasis} from '@/lib/guestReductionPolicy';

export const inCents=(amount:number)=>Math.round(amount*100);
export function directPreview(basis:GuestReductionBasis,count:number,disposition:string){
  if(!['bar-credit','review-refund','outstanding-balance'].includes(disposition))return null;
  // Mirror BookingReconciliationModal. A named exception is attached only to
  // a positive allocation selected by the operator, never to a refund review.
  const exception=basis.operationalAuthority&&disposition!=='review-refund'?
    {operationalException:{waivePenalty:true,transferGratuity:disposition==='bar-credit'}}:{};
  const result=previewGuestReduction({...basis,...exception},count,disposition as Parameters<typeof previewGuestReduction>[2]);
  if(!result||disposition==='bar-credit'&&!result.barCreditAmount||disposition==='outstanding-balance'&&!result.outstandingBalanceAllocationAmount)return null;
  const parts=[result.ticketAmount,result.ticketGratuityAmount,result.barTabAmount,result.otherAmount,
    result.refundReviewAmount,result.forfeitedAmount,result.gratuityForfeitedAmount,result.gratuityReviewAmount].map(inCents);
  if(!parts.every(n=>Number.isSafeInteger(n)&&n>=0)||!parts[0]||
    parts.reduce((sum,n)=>sum+n,0)!==inCents(result.totalRetainedValue)||
    inCents(result.newOutstanding)!==Math.max(0,inCents(result.totalRetainedValue)-inCents(basis.amountPaid)))return null;
  return result;
}

export type DirectReduction={
  allocation:NonNullable<ReturnType<typeof directPreview>>&{policyApplied:true;recordedByStaffId:string;recordedAt:string};
  request:string;retired:number[];live:number[];barCredit:number;refundReview:number;forfeited:number;
};
