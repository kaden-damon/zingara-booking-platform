import assert from "node:assert/strict";
import test from "node:test";
import { buildMonthlyGuestReviewReport, createMonthlyGuestReviewPdf, reviewReportMonth, type MonthlyReviewRow } from "./monthlyGuestReviewReport";
import { parseReviewRatingFilters, reviewStarLabel, type ReviewRatingCategory } from "./reviewRatingFilters";

const row = (id:string, patch:Partial<MonthlyReviewRow>={}):MonthlyReviewRow => ({id,invitationId:id,bookingId:id,bookingReference:`ZNG-${id}`,showId:"show",venue:"cape-town",performanceDate:"2026-11-15",invitationType:"automated_verified",rating:5,ambienceRating:null,foodRating:4,serviceRating:5,valueRating:null,reviewText:"An amazing show and delicious food.",submittedAt:"2026-11-15T12:00:00Z",moderationStatus:"needs_review",...patch});
const report=(rows:MonthlyReviewRow[],venue:"all"|"cape-town"|"johannesburg"="all")=>buildMonthlyGuestReviewReport({rows,month:"2026-11",venue,basis:"submission",asOf:"2026-11-30T12:00:00Z"});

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

test("category and multiple stars select actual submitted scores, not overall scores",()=>{
 const rows=[row("a",{rating:5,foodRating:1}),row("b",{rating:1,foodRating:2}),row("c",{foodRating:5}),row("d",{foodRating:null}),row("e",{venue:"johannesburg",foodRating:1})];
 const r=buildMonthlyGuestReviewReport({rows,month:"2026-11",venue:"cape-town",asOf:"2026-11-30T12:00:00Z",category:"food",stars:[1,2]});
 assert.equal(r.total,2);assert.equal(r.average,1.5);assert.deepEqual(r.distribution.map(x=>x.count),[0,0,0,1,1]);assert.equal(r.categories.find(c=>c.label==="Service")?.average,5);
 assert.equal(r.positives.find(t=>t.label==="Food praised")?.count,2);
 const pdf=Buffer.from(createMonthlyGuestReviewPdf(r)).toString();assert.ok(pdf.includes("FOOD AVERAGE"));assert.ok(pdf.includes("Food | 1, 2 stars"));
 assert.equal(buildMonthlyGuestReviewReport({rows,month:"2026-11",venue:"all",asOf:"2026-11-30T12:00:00Z",category:"food"}).total,4);
});

test("performance is the default and includes cross-month submissions with unique invited-booking rates",()=>{
 const rows=[row("late",{submittedAt:"2026-12-05T12:00:00Z"}),row("october",{performanceDate:"2026-10-31"}),row("future",{submittedAt:"2026-12-09T12:00:00Z"}),row("manual",{invitationType:"manual_link"})];
 const invited={bookingId:"late",showId:"show",venue:"cape-town" as const,bookingReference:"ZNG-late"};
 const input={rows,month:"2026-11",venue:"all" as const,asOf:"2026-12-07T12:00:00Z",sentInvitations:[invited,invited,{...invited,bookingId:"no-response"}]};
 const r=buildMonthlyGuestReviewReport(input);
 assert.equal(r.basis,"performance");assert.equal(r.total,2);assert.equal(r.invitedBookings,2);assert.equal(r.matchedResponses,1);assert.equal(r.responseRate,0.5);
 assert.equal(r.byVenue.find(v=>v.venue==="cape-town")?.responseRate,0.5);
 assert.equal(buildMonthlyGuestReviewReport({...input,basis:"submission"}).total,2);
 const pdf=Buffer.from(createMonthlyGuestReviewPdf(r)).toString();assert.ok(pdf.includes("Performance Date"));assert.ok(pdf.includes("50.0%"));assert.ok(pdf.includes("0.62 0.48 0.17 rg"));
 assert.equal(buildMonthlyGuestReviewReport({...input,stars:[1]}).responseRate,0);
 assert.equal(buildMonthlyGuestReviewReport({...input,sentInvitations:[]}).responseRate,null);
});
test("all five rating categories, empty results and filter validation",()=>{
 assert.equal(reviewStarLabel(1),"1 star");assert.equal(reviewStarLabel(2),"2 stars");
 const values={overall:5,ambiance:4,food:3,service:2,value:1};
 const rows=[row("a",{rating:5,ambienceRating:4,foodRating:3,serviceRating:2,valueRating:1})];
 for(const [category,value] of Object.entries(values)){
  const input={rows,month:"2026-11",venue:"all" as const,asOf:"2026-11-30T12:00:00Z",category:category as ReviewRatingCategory};
  assert.equal(buildMonthlyGuestReviewReport({...input,stars:[value]}).average,value);
  assert.equal(buildMonthlyGuestReviewReport({...input,stars:[value===5?1:5]}).total,0);
 }
 assert.deepEqual(parseReviewRatingFilters(),{category:"overall",stars:[]});
 assert.deepEqual(parseReviewRatingFilters("food","1,2,2"),{category:"food",stars:[2,1]});
 for(const [category,stars] of [["bad",""],["food","0"],["food","1,6"],["food","1,,2"],["food","1.5"],["__proto__",""]])assert.throws(()=>parseReviewRatingFilters(category,stars));
});
