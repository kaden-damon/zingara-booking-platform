import {db} from './db';

// A zeroed manual line still exists for audit. Other cancelled or failed entries
// must continue to stop admission and commercial changes.
export function activeReceiptSql(){
  return db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='eft_corrections'").get()?
    ` AND NOT (receipts.status='cancelled' AND receipts.amount=0 AND receipts.fee=0 AND EXISTS (
      SELECT 1 FROM eft_corrections ec JOIN eft_evidence ee ON ee.receipt=ec.receipt
      WHERE ec.receipt=receipts.id AND ec.booking_id=receipts.booking_id AND ec.after_amount=0))`:'';
}
