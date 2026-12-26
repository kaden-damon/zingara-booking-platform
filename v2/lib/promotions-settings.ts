import {randomUUID} from 'node:crypto';
import {normalizePromoCode} from '@/lib/pricing';
import {getPromoStatus} from '@/lib/supabase/promoCodes';
import {parseJohannesburgDateTimeInput,toJohannesburgDateTimeInput} from '@/lib/publicBookingSales';
import {expectInput,type Access} from './access';
import {venues,type Venue,type Actor} from './common';
import {atomic,audit,db} from './db';
import {requireGrantOwner} from './scam-access';
import {promoQuery,promotionsInstalled,type PromoRow} from './promotions';

const stale='This promotion changed. Refresh and review the current settings.';

// Creation and activation are separate. An active flag cannot come from an
// insert, a normal edit, or a direct update without its matching owner event.
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS promo_codes(
    id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,name TEXT NOT NULL,
    discount_type TEXT NOT NULL CHECK(discount_type IN ('fixed','percentage')),
    discount_value INTEGER NOT NULL CHECK(discount_value>0 AND discount_value<=9999999999
      AND (discount_type='fixed' OR discount_value<=10000)),
    active INTEGER NOT NULL DEFAULT 0 CHECK(active IN(0,1)),
    location TEXT CHECK(location IN('cape-town','johannesburg')),show_id INTEGER REFERENCES shows,
    valid_from TEXT, valid_until TEXT,usage_limit INTEGER CHECK(usage_limit>0),
    revision INTEGER NOT NULL UNIQUE REFERENCES events,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK(valid_from IS NULL OR valid_until IS NULL OR valid_from<=valid_until)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS promo_redemptions(
    booking_id INTEGER PRIMARY KEY REFERENCES bookings,promo_code_id TEXT NOT NULL REFERENCES promo_codes,
    code TEXT NOT NULL,revision INTEGER NOT NULL REFERENCES events,subtotal INTEGER NOT NULL CHECK(subtotal>0),
    discount INTEGER NOT NULL CHECK(discount>0 AND discount<=subtotal),
    booking_reference TEXT NOT NULL UNIQUE,customer_id INTEGER NOT NULL REFERENCES customers,show_id INTEGER NOT NULL REFERENCES shows,
    location TEXT NOT NULL,zone TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN('reserved','confirmed','expired')),
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE INDEX IF NOT EXISTS promo_usage ON promo_redemptions(promo_code_id,state);
  CREATE INDEX IF NOT EXISTS promo_search ON promo_redemptions(code,state);
  CREATE TRIGGER IF NOT EXISTS promo_start BEFORE INSERT ON promo_codes
    WHEN NEW.active<>0 OR NOT EXISTS(SELECT 1 FROM events WHERE id=NEW.revision AND target=NEW.id
      AND action='promo.created' AND actor='owner')
    BEGIN SELECT RAISE(ABORT,'Create a disabled promotion'); END;
  CREATE TRIGGER IF NOT EXISTS promo_action BEFORE UPDATE ON promo_codes
    WHEN NEW.id<>OLD.id OR NEW.revision<=OLD.revision OR NOT EXISTS(
      SELECT 1 FROM events WHERE id=NEW.revision AND target=OLD.id AND actor='owner'
      AND json_extract(data,'$.previous')=OLD.revision
      AND action=CASE WHEN OLD.active=NEW.active THEN 'promo.updated'
        WHEN NEW.active THEN 'promo.enabled' ELSE 'promo.disabled' END)
    BEGIN SELECT RAISE(ABORT,'Explicit promotion action required'); END;
  CREATE TRIGGER IF NOT EXISTS promo_keep BEFORE DELETE ON promo_codes
    BEGIN SELECT RAISE(ABORT,'Promotion retained'); END;
  CREATE TRIGGER IF NOT EXISTS promo_claim BEFORE INSERT ON promo_redemptions
    WHEN NEW.state<>'reserved' OR NOT EXISTS(SELECT 1 FROM promo_codes p WHERE p.id=NEW.promo_code_id
      AND p.code=NEW.code AND p.active=1 AND p.revision=NEW.revision
      AND (p.usage_limit IS NULL OR p.usage_limit>(SELECT count(*) FROM promo_redemptions r
        WHERE r.promo_code_id=p.id AND state<>'expired')))
    BEGIN SELECT RAISE(ABORT,'Promotion unavailable'); END;
  CREATE TRIGGER IF NOT EXISTS redemption_keep BEFORE DELETE ON promo_redemptions
    BEGIN SELECT RAISE(ABORT,'Redemption retained'); END;
  CREATE TRIGGER IF NOT EXISTS redemption_fixed BEFORE UPDATE OF booking_id,promo_code_id,code,revision,subtotal,discount,
    booking_reference,customer_id,show_id,location,zone,created ON promo_redemptions
    BEGIN SELECT RAISE(ABORT,'Redemption immutable'); END;
  CREATE TRIGGER IF NOT EXISTS redemption_final BEFORE UPDATE OF state ON promo_redemptions
    WHEN OLD.state<>'reserved' OR NEW.state='reserved' OR NOT EXISTS(
      SELECT 1 FROM bookings WHERE id=OLD.booking_id
      AND ((NEW.state='confirmed' AND status='confirmed' AND archived=0)
        OR (NEW.state='expired' AND status='cancelled' AND archived=1 AND paid=0)))
    BEGIN SELECT RAISE(ABORT,'Invalid redemption transition'); END;`);
}

function describe(row:PromoRow){
  return {id:row.id,code:row.code,name:row.name,discountType:row.discount_type,discountValue:row.discount_value/100,
    active:!!row.active,status:getPromoStatus(row),validFrom:toJohannesburgDateTimeInput(row.valid_from),
    validUntil:toJohannesburgDateTimeInput(row.valid_until),location:row.location as Venue|null,showId:row.show_id?Number(row.show_id):null,
    usageLimit:row.usage_limit,redemptionCount:row.confirmed,reserved:row.redemption_count-row.confirmed,
    totalDiscountGiven:row.total_discount_given,revision:row.revision};
}
export function promotionsDesk(actor:Actor){
  requireGrantOwner(actor);
  const installed=promotionsInstalled();
  const rows=installed?db().prepare(promoQuery+' ORDER BY p.created_at DESC,p.rowid DESC').all() as unknown as PromoRow[]:[];
  // A renamed code must still link to the exact values saved with earlier bookings.
  const used=new Map<string,string[]>();
  if(installed)for(const r of db().prepare("SELECT DISTINCT promo_code_id,code FROM promo_redemptions WHERE state='confirmed'").all()){
    const id=String(r.promo_code_id);
    const codes=used.get(id)??[];
    codes.push(String(r.code));used.set(id,codes);
  }
  const shows=db().prepare(`SELECT id,date,time,venue FROM shows WHERE status NOT IN('archived','venue_closure') AND buyout=0
    AND date>=date('now','+2 hours') ORDER BY date,time,id`).all()
    .map(s=>({id:Number(s.id),venue:s.venue as Venue,label:s.date+' · '+s.time+' · '+venues[s.venue as Venue]}));
  return {promotions:rows.map(row=>({...describe(row),redeemedAs:used.get(row.id)??[]})),shows};
}
export type PromotionDesk=ReturnType<typeof promotionsDesk>;

const fields=['code','name','discountType','discountValue','usageLimit','location','showId','validFrom','validUntil'];
function terms(input:Record<string,unknown>,current?:PromoRow){
  const code=typeof input.code==='string'?normalizePromoCode(input.code):'';
  const name=typeof input.name==='string'?input.name.trim():'';
  const {discountType,discountValue,usageLimit,location,showId,validFrom,validUntil}=input;
  expectInput(code&&code.length<=80&&name&&name.length<=254&&!/\p{Cc}/u.test(code+name),'Enter a promo code and internal name.');
  expectInput((discountType==='fixed'||discountType==='percentage')&&typeof discountValue==='number'&&discountValue>0&&
    discountValue<=99999999.99&&(discountType==='fixed'||discountValue<=100)&&Number(discountValue.toFixed(2))===discountValue,
    'Enter a positive discount with up to two decimal places. Percentages cannot exceed 100.');
  expectInput(usageLimit===null||(typeof usageLimit==='number'&&Number.isSafeInteger(usageLimit)&&usageLimit>0&&usageLimit<=2147483647),
    'Enter a positive whole number for the usage limit.');
  expectInput(usageLimit===null||usageLimit>=(current?.redemption_count??0),'The usage limit must cover existing bookings and holds.',409);
  expectInput(location===null||location==='cape-town'||location==='johannesburg','Choose a venue.');
  if(showId!==null){
    expectInput(typeof showId==='number'&&Number.isSafeInteger(showId),'Choose a performance.');
    const show=db().prepare('SELECT venue,status,buyout FROM shows WHERE id=?').get(showId);
    expectInput(show&&(!location||show.venue===location)&&(!show.buyout&&!['archived','venue_closure'].includes(String(show.status))
      ||showId===Number(current?.show_id)),'Choose a performance at the selected venue.');
  }
  expectInput(typeof validFrom==='string'&&typeof validUntil==='string','Check the promotion dates.');
  const from=parseJohannesburgDateTimeInput(validFrom),until=parseJohannesburgDateTimeInput(validUntil);
  expectInput(from!==undefined&&until!==undefined&&(!from||!until||from<=until),'Check the promotion dates.');
  const duplicate=db().prepare('SELECT id FROM promo_codes WHERE code=? AND id<>?').get(code,current?.id??'');
  expectInput(!duplicate,'A promo code with that code already exists.',409);
  return {code,name,discountType,discountValue,usageLimit,location,showId:showId as number|null,validFrom:from,validUntil:until};
}

export function changePromotion(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  const {action,revision}=input;
  const create=action==='create',edit=action==='edit';
  const keys=['action',...(!create?['id','revision']:[]),...(create||edit?fields:[])];
  expectInput((create||edit||action==='activate'||action==='disable')&&keys.length===Object.keys(input).length&&
    keys.every(k=>Object.hasOwn(input,k))&&(create||(typeof input.id==='string'&&Number.isSafeInteger(revision))),
    'Choose a valid promotion action.');
  return atomic(()=>{
    install();
    const id=create?randomUUID():String(input.id);
    const current=create?undefined:db().prepare(promoQuery+' WHERE p.id=?').get(id) as unknown as PromoRow|undefined;
    expectInput(create||(current&&current.revision===revision),stale,409);
    const before=current?describe(current):null;
    const active=action==='activate'||(edit&&!!current?.active);
    const next=create||edit?terms(input,current):null;
    if(!next&&active===before?.active)return {id,revision:before.revision};
    const event=create?'promo.created':edit?'promo.updated':active?'promo.enabled':'promo.disabled';
    audit(access.user.id,event,id,{previous:current?.revision??null,before,
      after:next?{...next,active}:{code:before?.code,active},source:create?'admin':'authorised_admin_action'});
    const version=Number(db().prepare('SELECT last_insert_rowid() id').get()!.id);
    if(next){
      const values=[next.code,next.name,next.discountType,Math.round(next.discountValue*100),next.usageLimit,next.location,
        next.showId,next.validFrom,next.validUntil,version];
      if(create)db().prepare(`INSERT INTO promo_codes(code,name,discount_type,discount_value,usage_limit,location,show_id,
        valid_from,valid_until,revision,id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(...values,id);
      else db().prepare(`UPDATE promo_codes SET code=?,name=?,discount_type=?,discount_value=?,usage_limit=?,location=?,
        show_id=?,valid_from=?,valid_until=?,revision=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(...values,id);
    }else db().prepare('UPDATE promo_codes SET active=?,revision=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(Number(active),version,id);
    return {id,revision:version};
  },access.checkFresh);
}
