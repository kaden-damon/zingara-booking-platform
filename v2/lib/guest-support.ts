import {expectInput} from './access';

// This is an isolated demonstration, never a switch for genuine intake or delivery.
export function guestSupport(){
  return process.env.Z2_LOCAL==='1' && process.env.Z2_GUEST_SUPPORT==='1';
}
export function requireGuestSupport(){
  expectInput(guestSupport(),'Guest support is unavailable.',503);
}
export function checkGuestPost(request:Request){
  requireGuestSupport();
  expectInput(request.headers.get('host')==='localhost:4270' &&
    request.headers.get('origin')==='http://localhost:4270' &&
    new URL(request.url).searchParams.getAll('dataset').every(d=>d==='preview'),'Preview only.',403);
}
