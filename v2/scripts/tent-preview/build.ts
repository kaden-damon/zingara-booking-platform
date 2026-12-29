// From v2: node --import tsx scripts/tent-preview/build.ts
// Build a static, read-only projection. Only the printed out/ directory is a preview artifact.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {db} from '../../lib/db';
import {guestInfo} from '../../lib/guest';
import {publicMaintenance} from '../../lib/maintenance';
import {performanceById} from '../../lib/availability';
import {fits, isSoldOut} from '../../lib/guest-types';

function projection(){
  process.env.Z2_MEMORY='1';
  const store=db();
  assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
  const observed=new Date('2099-01-01T12:00:00+02:00');
  const settings=structuredClone(defaultVenueSettings);
  const venues=['cape-town','johannesburg'] as const;
  for(const venue of venues)Object.assign(settings.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
  store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
  store.exec("INSERT INTO customers(id,name) VALUES(1,'Fictional group')");
  const insert=store.prepare("INSERT INTO shows VALUES(?,?,?,?,?,0,?,?,'{}')");
  const claim=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES(?,?,1,'online',?,'confirmed','paid',?,0,0,0)`);
  for(const [index,venue] of venues.entries()){
    const start=index*10;
    insert.run(start+1,venue,'2099-01-07','19:30','active','{}','{}');
    insert.run(start+2,venue,'2099-01-08','17:30','active',
      JSON.stringify({enabled:true,paymentPolicy:'full-payment-only',zonePrices:{'golden-circle':1250}}),
      JSON.stringify({'royal-booths':false}));
    insert.run(start+3,venue,'2099-01-08','20:00','active','{}','{}');
    insert.run(start+4,venue,'2099-01-09','19:30','sold_out','{}','{}');
    // Generate claims, never override the resulting Guest prices or availability.
    const offers=performanceById(start+2,observed)!.offers;
    for(const [zone,left] of [['middle-ring',0],['royal-balcony',3]] as const){
      const {remaining}=offers.find(offer=>offer.zone===zone)!;
      claim.run(venue+zone,start+2,remaining-left,zone);
    }
    for(let pair=0;pair<TWO_SEATER_BOOKING_LIMIT;pair++)claim.run(venue+pair,start+3,2,'golden-circle');
  }
  const info=guestInfo(observed);
  for(const venue of venues){
    const [open,limited,quota,sold]=info.venues[venue].shows;
    assert(open.offers.length===4 && open.offers.every(offer=>fits(open,offer.zone,6)));
    assert(limited.fullOnly && fits(limited,'golden-circle',2) && !fits(limited,'middle-ring',2));
    assert(fits(limited,'royal-balcony',3) && !fits(limited,'royal-balcony',4));
    assert(quota.twoLimit && !fits(quota,'golden-circle',2) && fits(quota,'golden-circle',3));
    assert(isSoldOut(sold));
  }
  const maintenance=publicMaintenance();
  assert(!maintenance.enabled);
  return {info,maintenance};
}

process.umask(0o077);
assert.equal(process.versions.node.split('.')[0],'24');
const root=resolve('../local-evidence');
mkdirSync(root,{recursive:true});
assert(lstatSync(root).isDirectory());
const work=mkdtempSync(resolve(root,'tent-preview-'));
const app=resolve(work,'app');
mkdirSync(resolve(app,'book'),{recursive:true});
writeFileSync(resolve(app,'projection.json'),JSON.stringify(projection()));
for(const name of ['layout.tsx','page.tsx'])copyFileSync('scripts/tent-preview/'+name,resolve(app,name));
writeFileSync(resolve(app,'book/page.tsx'),"export {default} from '../page';\n");
writeFileSync(resolve(work,'tsconfig.json'),JSON.stringify({extends:'../../v2/tsconfig.json',
  compilerOptions:{typeRoots:['../../v2/node_modules/@types','../../node_modules/@types']},
  include:['next-env.d.ts','app/**/*.tsx','.next/types/**/*.ts']}));
writeFileSync(resolve(work,'next.config.mjs'),"export default {output:'export',trailingSlash:true,outputFileTracingRoot:process.cwd(),images:{unoptimized:true},experimental:{cpus:2}};\n");
copyFileSync('postcss.config.mjs',resolve(work,'postcss.config.mjs'));
const next=createRequire(import.meta.url).resolve('next/dist/bin/next');
execFileSync(process.execPath,[next,'build','--webpack'],{cwd:work,stdio:'inherit',
  env:{PATH:process.env.PATH,HOME:work,TMPDIR:process.env.TMPDIR,NEXT_TELEMETRY_DISABLED:'1',
    NODE_OPTIONS:'--require "'+resolve('scripts/loopback.cjs')+'"'}});

const out=resolve(work,'out');
function assets(folder:string,names:string[]){
  const source=resolve('public',folder);
  assert(lstatSync(source).isDirectory());
  mkdirSync(resolve(out,folder));
  for(const name of names){
    const file=resolve(source,name);
    assert(lstatSync(file).isFile());
    copyFileSync(file,resolve(out,folder,name));
  }
}
assets('brand',['cape-town.webp','johannesburg.webp','MarkBlack.png','HeaderZ.png']);
const chunks=readdirSync('public/tent').filter(file=>/^(viewer|chunk)-[A-Z0-9]{8}\.js$/.test(file));
assert(chunks.some(name=>name.startsWith('viewer-')));
assets('tent',['index.html','style.css','main.js','MarkBlack.png','zingara.svg','crest.svg','manrope.woff2','garamond.ttf',...chunks]);
for(const file of ['index.html','book/index.html']){
  const page=readFileSync(resolve(out,file),'utf8');
  assert(page.includes('Step Into Zingara') && !page.includes('My bookings') && !page.includes('Legal Centre'));
}
console.log(out);
