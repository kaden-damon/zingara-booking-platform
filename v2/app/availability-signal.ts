import type {Offer,Performance} from '../lib/common';
import {isSoldOut} from '../lib/guest-types';

// A restriction is visible only when supported by existing sales and seating
// data. Do not infer urgency from a seat-count threshold.
export function offerSignal(show:Performance,offer:Offer){
  if(isSoldOut(show))return 'sold-out';
  if(!offer.open)return show.eligible&&offer.remaining<offer.min?'sold-out':'unavailable';
  return offer.remaining<offer.max?'limited':'available';
}

export function dateSignal(shows:Performance[]){
  if(!shows.length)return 'unavailable';
  if(shows.every(isSoldOut))return 'sold-out';
  return shows.some(show=>show.bookable&&!show.twoLimit&&show.offers.every(o=>offerSignal(show,o)==='available'))
    ?'available':'limited';
}
