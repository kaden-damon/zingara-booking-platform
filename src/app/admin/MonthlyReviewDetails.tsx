"use client";

import { useEffect, useState } from "react";
import type { MonthlyReviewDetail, ReviewDetailSection } from "@/lib/supabase/reviewAnalyticsServer";
import type { ReviewAnalyticsFeedbackRow } from "@/lib/reviews/reviewAnalytics";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import { reviewCategories, reviewStarLabel } from "@/lib/reviews/reviewRatingFilters";

const score=(n:number|null)=>n===null?"Not rated":`${n.toFixed(2)} / 5`;
const rate=(n:number|null)=>n===null?"Not available":`${(n*100).toFixed(1)}%`;
const venue=(v:string)=>v==="cape-town"?"Cape Town":"Johannesburg";
const button="min-h-11 rounded-full border border-[#D8C36A]/40 px-4 py-2 text-sm text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black disabled:cursor-not-allowed disabled:opacity-40";

export default function MonthlyReviewDetails({section,query,cache,onOpenReview}:{section:ReviewDetailSection;query:string;cache:Map<string,MonthlyReviewDetail>;onOpenReview?:(id:string,status:string)=>void}){
  const [page,setPage]=useState(1),[data,setData]=useState<MonthlyReviewDetail|null>(null),[error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const key=`${section}:${page}`;
  useEffect(()=>{
    let active=true;
    const existing=cache.get(key);
    if(existing){Promise.resolve().then(()=>{if(active)setData(existing)});return()=>{active=false};}
    fetchSupabaseApi<{detail:MonthlyReviewDetail}>(`/api/admin/analytics/reviews?${query}&section=${section}&page=${page}`,{cache:"no-store"}).then(({detail})=>{cache.set(key,detail);if(active)setData(detail)}).catch((e)=>{if(active)setError(e instanceof Error?e.message:"Details couldn't be loaded.")});
    return()=>{active=false};
  },[query,section,page,key,cache,reload]);
  function turn(next:number){setData(null);setError("");setPage(next);}
  if(error)return <div><p role="alert" className="text-sm text-red-200">{error}</p><button type="button" className={`${button} mt-3`} onClick={()=>{setError("");setReload(r=>r+1)}}>Retry</button></div>;
  if(!data)return <p role="status" className="text-sm text-zinc-400">Loading details...</p>;
  function pagination(current:number,pages:number,total:number,label:string){return <div className="mt-4 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-zinc-500">{current} of {pages} · {total} {label}</span><div className="flex gap-2"><button type="button" className={button} disabled={current<=1} onClick={()=>turn(current-1)}>Previous</button><button type="button" className={button} disabled={current>=pages} onClick={()=>turn(current+1)}>Next</button></div></div>;}
  function feedback(rows:ReviewAnalyticsFeedbackRow[],title:string){return <div><h4 className="font-semibold">{title}</h4>{rows.length===0?<p className="mt-3 text-sm text-zinc-500">No feedback in this selection.</p>:rows.map(r=><article key={r.id} className="mt-3 border-t border-white/10 py-3"><div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong>{reviewStarLabel(r.rating)} · {r.displayName}</strong>{onOpenReview&&<button type="button" className={button} onClick={()=>onOpenReview(r.id,r.status)}>Open Review</button>}</div><p className="mt-1 text-xs text-zinc-500">{venue(r.venue)} · {r.performanceDate} · {r.status.replaceAll("_"," ")}</p><p className="mt-2 text-sm text-zinc-300">{r.preview}</p>{r.contactRequested&&<p className="mt-2 text-xs text-amber-200">Contact requested</p>}</article>)}</div>;}
  if(data.section==="performances")return <>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Performance","Reviews","Rating","Response","Contact requested"].map(t=><th key={t} className="px-2 pb-3 text-xs text-zinc-500">{t}</th>)}</tr></thead><tbody>{data.rows.map(r=><tr key={r.id} className="border-t border-white/10"><td className="p-2">{r.date}<span className="block text-xs text-zinc-400">{venue(r.venue)} · {r.time}</span></td><td className="p-2">{r.reviewsReceived}</td><td className="p-2">{score(r.guestRating)}</td><td className="p-2">{rate(r.responseRate)}</td><td className="p-2">{r.contactRequested}</td></tr>)}</tbody></table></div>
    {!data.total&&<p className="text-sm text-zinc-500">No reviewed performances.</p>}
    {pagination(data.page,data.pages,data.total,"performances")}
    <details className="mt-4 border-t border-white/10 pt-4"><summary className="cursor-pointer text-sm font-semibold">Review trend</summary><div className="mt-3 grid gap-2 sm:grid-cols-2">{data.trend.map(r=><p key={r.period} className="text-xs text-zinc-400">{r.period} · {r.reviewsReceived} reviews · {score(r.guestRating)}</p>)}</div></details>
  </>;
  if(data.section==="venues")return <><div className="grid gap-4 sm:grid-cols-2">{data.rows.map(r=><div key={r.venue}><h4 className="font-semibold">{venue(r.venue)}</h4><dl className="mt-3 space-y-2 text-sm">{[["Reviews",r.reviewsReceived],["Guest rating",score(r.guestRating)],["Public rating",score(r.publicRating)],["Response",rate(r.responseRate)],["Published",r.published],["Contact requested",r.contactRequested]].map(([l,v])=><div key={l} className="flex justify-between gap-3"><dt className="text-zinc-400">{l}</dt><dd>{v}</dd></div>)}</dl></div>)}</div><details className="mt-5 border-t border-white/10 pt-4"><summary className="cursor-pointer text-sm font-semibold">Published rating distribution</summary>{data.publicDistribution.map(r=><p key={r.rating} className="mt-2 text-sm text-zinc-400">{reviewStarLabel(r.rating)} · {r.count} · {rate(r.percentage)}</p>)}</details></>;
  if(data.section==="feedback")return <><div className="grid gap-6 lg:grid-cols-2">{feedback(data.recent,`Matching reviews · ${reviewCategories[data.category]}`)}{feedback(data.low,"1-2 star reviews")}</div>{pagination(data.page,data.pages,data.total,"reviews")}<dl className="mt-4 flex flex-wrap gap-4 border-t border-white/10 pt-4 text-xs text-zinc-400">{Object.entries(data.moderation).map(([key,value])=><div key={key}><dt>{({needsReview:"Needs review",notPublished:"Not published",published:"Published",unpublished:"Previously unpublished"})[key as keyof typeof data.moderation]}</dt><dd className="mt-1 text-white">{value}</dd></div>)}</dl></>;
  return <>
    <p className="text-sm text-zinc-300">{data.workflow.enabled?"Review requests are active.":"Review requests are currently off."}</p>
    <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">{[["Automated responses",data.kpis.automatedReviews],["Manual email",data.kpis.manualEmailReviews],["Manual link",data.kpis.manualLinkReviews],["Unrecorded source",data.kpis.unknownReviews],["Response rate",rate(data.kpis.responseRate)],["Attended bookings",data.funnel.attended],["Invitations created",data.funnel.invitationCreated],["Mailer accepted",data.funnel.mailerAccepted],["Submitted",data.funnel.submitted],["Published",data.funnel.published],["Publication rate",rate(data.kpis.publicationRate)],["Publication consent",rate(data.kpis.consentRate)],["Featured",data.kpis.featured]].map(([label,value])=><div key={label}><dt className="text-xs text-zinc-500">{label}</dt><dd className="mt-1 text-lg font-semibold">{value}</dd></div>)}</dl>
    <p className="mt-4 text-xs text-zinc-400">{data.kpis.matchedAutomatedResponses} matching responses / {data.funnel.mailerAccepted} accepted invitations.</p>
    <p className="mt-2 text-xs text-zinc-500">{new URLSearchParams(query).get("basis")==="submission"?"Response rate matches this month's submissions to invitations sent in the same month.":"Response rate includes invitations and later responses for this month's performances, up to the report time."} Attendance uses this month&apos;s performances. Mailer acceptance does not prove inbox delivery.</p>
  </>;
}
