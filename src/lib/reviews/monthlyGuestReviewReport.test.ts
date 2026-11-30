import assert from "node:assert/strict";
import test from "node:test";
import { buildMonthlyGuestReviewReport, createMonthlyGuestReviewPdf, reviewReportMonth, type MonthlyReviewRow } from "./monthlyGuestReviewReport";

const row = (id:string, patch:Partial<MonthlyReviewRow>={}):MonthlyReviewRow => ({id,invitationId:id,bookingId:id,bookingReference:`ZNG-${id}`,showId:"show",venue:"cape-town",rating:5,ambienceRating:null,foodRating:4,serviceRating:5,valueRating:null,reviewText:"An amazing show and delicious food.",submittedAt:"2026-11-15T12:00:00Z",moderationStatus:"needs_review",...patch});
const report=(rows:MonthlyReviewRow[],venue:"all"|"cape-town"|"johannesburg"="all")=>buildMonthlyGuestReviewReport({rows,month:"2026-11",venue,asOf:"2026-11-30T12:00:00Z"});

test("all publication states count, and missing category scores are not zero",()=>{
 const r=report([row("a"),row("b",{rating:1,moderationStatus:"not_published",foodRating:null,serviceRating:1}),row("c",{rating:3,moderationStatus:"published",foodRating:2})]);
 assert.equal(r.total,3);assert.equal(r.average,3);assert.equal(r.categories.find(c=>c.label==="Food")?.average,3);assert.equal(r.categories.find(c=>c.label==="Food")?.count,2);assert.equal(r.categories.find(c=>c.label==="Value")?.average,null);assert.equal(r.distribution.reduce((s,r)=>s+r.count,0),3);
});
test("deduplicates actual identities and replays, not unrelated guests with the same words",()=>{
 const a=row("a");const r=report([a,a,row("copy",{invitationId:"a"}),row("replay",{bookingId:"a"}),row("b"),row("qa",{bookingReference:"QA-EXAMPLE"})]);
 assert.equal(r.total,2);assert.equal(r.excludedDuplicates,3);assert.equal(r.excludedTests,1);
});
test("uses submission month in SAST, venue filters and genuine as-of cutoff",()=>{
 const rows=[row("a",{submittedAt:"2026-10-31T22:00:00Z"}),row("b",{venue:"johannesburg",showId:"other"}),row("c",{submittedAt:"2026-11-30T22:00:00Z"}),row("d",{submittedAt:"2026-11-30T14:00:00Z"})];
 assert.equal(report(rows).total,2);assert.equal(report(rows,"cape-town").total,1);assert.equal(report(rows,"johannesburg").total,1);
 assert.equal(reviewReportMonth("2026-11").to,"2026-12-01T00:00:00+02:00");assert.throws(()=>reviewReportMonth("2026-13"));assert.throws(()=>reviewReportMonth("bad"));
});
test("themes require explicit repeated comments, not ratings or bare topic mentions",()=>{
 const r=report([row("a"),row("b"),row("c",{reviewText:"Food was cold. The service was slow.",rating:5}),row("d",{reviewText:"The food was cold. Food, staff, show.",rating:1}),row("e",{reviewText:"Not delicious and not an amazing show."})]);
 assert.equal(r.positives.find(t=>t.label==="Food praised")?.count,2);assert.equal(r.complaints.find(t=>t.label==="Food quality or menu complaints")?.count,2);assert.equal(r.complaints.some(t=>t.label==="Slow or inattentive service"),false);
});
test("empty reports and PDF generation remain valid without invented scores",()=>{
 const r=report([]);assert.equal(r.average,null);assert.ok(r.categories.every(c=>c.average===null&&c.count===0));assert.ok(Buffer.from(createMonthlyGuestReviewPdf(r)).toString().startsWith("%PDF-1.4"));
});
