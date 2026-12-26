import {db} from './db';

export const installed=()=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='checkout_holds' AND type='table'").get();

// Never release an unrelated, paid, ticketed, communicated or seated reservation.
// Public checkout cannot assign a table. Unexpected claims need review.
export const untouched=`b.imported=0 AND b.source='online' AND b.archived=0 AND b.status='pending_payment'
  AND b.payment='pending_payment' AND b.paid=0 AND b.total=b.balance AND b.total>0
  AND json_extract(b.details,'$.bookingOrigin')='customer_public'
  AND NOT EXISTS(SELECT 1 FROM receipts WHERE booking_id=b.id)
  AND NOT EXISTS(SELECT 1 FROM tickets WHERE booking_id=b.id)
  AND NOT EXISTS(SELECT 1 FROM outbox WHERE booking_id=b.id)
  AND NOT EXISTS(SELECT 1 FROM tables WHERE booking_id=b.id)`;

// Alias b is shared with the expiry writer. Filter only unambiguous expired
// native holds. A successful decision reserves stock until issuance finishes.
export function activeClaim(at:number){
  // On partial installations or a missing receipt panel, retain every claim.
  // Only a complete evidence chain can establish that seats may be released.
  const evidence=db().prepare(`SELECT count(*) available FROM sqlite_schema WHERE type='table'
    AND name IN ('checkout_holds','checkout_decisions','guest_orders','receipts','tickets','outbox','tables')`).get();
  if(evidence?.available!==7)return {sql:'',args:[]};
  return {sql:` AND NOT (b.status='pending_payment' AND b.imported=0 AND EXISTS(
    SELECT 1 FROM checkout_holds h JOIN guest_orders o ON o.booking_id=h.booking_id AND o.ref=b.ref
    LEFT JOIN checkout_decisions d ON d.booking_id=h.booking_id
    WHERE h.booking_id=b.id AND h.expires<=? AND d.booking_id IS NULL AND ${untouched}))`,args:[at]};
}
