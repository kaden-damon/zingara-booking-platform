"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { MonthlyReviewDetail, ReviewDetailSection } from "@/lib/supabase/reviewAnalyticsServer";
import { AdminCollapsibleSection } from "./AdminCollapsibleSection";
import type { MonthlyGuestReviewReport as Report, ReviewReportVenue } from "@/lib/reviews/monthlyGuestReviewReport";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import { getAdminAuthSession } from "@/lib/supabase/auth";
import ZingaraDatePicker from "./ZingaraDatePicker";
import { reviewCategories, type ReviewRatingCategory } from "@/lib/reviews/reviewRatingFilters";

const score = (value:number|null) => value === null ? "Not rated" : `${value.toFixed(2)} / 5`;
const label = (v:string) => v === "cape-town" ? "Cape Town" : v === "johannesburg" ? "Johannesburg" : "All locations";
function currentMonth() { return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Johannesburg",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).slice(0,7); }
const button = "min-h-11 rounded-full border border-[#D8C36A]/45 px-4 py-2 text-sm font-semibold text-[#F2D66C] transition hover:bg-[#D8C36A] hover:text-black active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#D8C36A] disabled:cursor-not-allowed disabled:opacity-40";
const ReviewDetails = dynamic(()=>import("./MonthlyReviewDetails"));

function SecondaryInformation({query,onOpenReview}:{query:string;onOpenReview?:(id:string,status:string)=>void}){
  const [open,setOpen]=useState<ReviewDetailSection[]>([]);
  const cache=useMemo(()=>new Map<string,MonthlyReviewDetail>(),[]);
  return <div className="mt-6 space-y-3">{([['performances','Performance breakdown'],['venues','Venue comparison'],['invitations','Review invitation statistics'],['feedback','Recent feedback and low-rated reviews']] as const).map(([section,title])=><AdminCollapsibleSection key={section} title={title} open={open.includes(section)} onOpenChange={(value)=>setOpen(s=>value?[...s,section]:s.filter(x=>x!==section))}>{open.includes(section)&&<ReviewDetails section={section} query={query} cache={cache} onOpenReview={onOpenReview}/>}</AdminCollapsibleSection>)}</div>;
}

export default function MonthlyGuestReviewReport({permittedLocations,onOpenReview}:{permittedLocations:("cape-town"|"johannesburg")[];onOpenReview?:(id:string,status:string)=>void}) {
  const [month,setMonth]=useState(currentMonth),[venue,setVenue]=useState<ReviewReportVenue>(permittedLocations.length>1?"all":permittedLocations[0]??"all");
  const [report,setReport]=useState<Report|null>(null),[loading,setLoading]=useState(true),[downloading,setDownloading]=useState(false),[error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const [category,setCategory]=useState<ReviewRatingCategory>("overall"),[stars,setStars]=useState<number[]>([]);
  const query=new URLSearchParams({month,venue,category,stars:stars.join(",")}).toString();
  useEffect(()=>{
    let active=true;const controller=new AbortController();
    fetchSupabaseApi<{report:Report}>(`/api/admin/analytics/reviews?${query}`,{cache:"no-store",signal:controller.signal}).then((r)=>{if(active)setReport(r.report)}).catch((e)=>{if(active)setError(e instanceof Error?e.message:"The report couldn't be loaded.")}).finally(()=>{if(active)setLoading(false)});
    return ()=>{active=false;controller.abort()};
  },[query,reload]);
  function changeMonth(value:string){const next=value?value.slice(0,7):currentMonth();if(next===month)return;setMonth(next);setReport(null);setLoading(true);setError("");}
  function changeVenue(value:ReviewReportVenue){if(value===venue)return;setVenue(value);setReport(null);setLoading(true);setError("");}
  function changeRating(next:ReviewRatingCategory,values:number[]){if(next===category&&values.join(",")===stars.join(","))return;setCategory(next);setStars(values);setReport(null);setLoading(true);setError("");}
  async function download(){
    if(downloading||loading||!report)return;
    setDownloading(true);setError("");
    try{
      const auth=await getAdminAuthSession();if(!auth)throw Error("Please sign in again.");
      const r=await fetch(`/api/admin/analytics/reviews?${query}&${new URLSearchParams({format:"pdf",asOf:report.asOf})}`,{cache:"no-store",headers:{Authorization:`Bearer ${auth.session.access_token}`}});
      if(!r.ok){const body=await r.json().catch(()=>({}));throw Error(body.error??"The PDF couldn't be downloaded. Try again.");}
      const href=URL.createObjectURL(await r.blob()),a=document.createElement("a");a.href=href;a.download=`Zingara_Guest_Reviews_${month}_${venue}.pdf`;document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(href);
    }catch(e){setError(e instanceof Error?e.message:"The PDF couldn't be downloaded.");}finally{setDownloading(false);}
  }
  return <div className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="zingara-heading text-2xl font-bold">Guest Reviews Report</h2><button className={`${button} bg-[#D8C36A] text-black`} type="button" disabled={loading||downloading||!report} onClick={()=>void download()}>{downloading?"Preparing PDF...":"Download PDF"}</button></div>
    <div className="mt-5 flex flex-wrap items-end gap-3"><div className="w-56 max-w-full"><ZingaraDatePicker label="Report month" selectionMode="month" clearLabel="This month" placeholder="Choose month" value={`${month}-01`} onChange={changeMonth}/></div><div aria-label="Report location" className="flex flex-wrap gap-2">{(permittedLocations.length>1?["all",...permittedLocations]:permittedLocations).map((v)=><button key={v} type="button" disabled={downloading} aria-pressed={venue===v} onClick={()=>changeVenue(v as ReviewReportVenue)} className={`${button} ${venue===v?"bg-[#D8C36A] text-black":""}`}>{label(v)}</button>)}</div></div>
    <div className="mt-4 space-y-3"><div role="group" aria-label="Rating category" className="flex flex-wrap gap-2">{(Object.entries(reviewCategories) as [ReviewRatingCategory,string][]).map(([key,name])=><button key={key} type="button" aria-pressed={category===key} disabled={downloading} onClick={()=>changeRating(key,stars)} className={`${button} ${category===key?"bg-[#D8C36A] text-black":""}`}>{name}</button>)}</div><div role="group" aria-label="Star rating" className="flex flex-wrap gap-2">{[0,5,4,3,2,1].map(n=><button key={n} type="button" aria-label={n?`${n} stars`:"All ratings"} aria-pressed={n?stars.includes(n):!stars.length} disabled={downloading} onClick={()=>changeRating(category,n?(stars.includes(n)?stars.filter(s=>s!==n):[...stars,n].sort((a,b)=>b-a)):[])} className={`${button} ${(n?stars.includes(n):!stars.length)?"bg-[#D8C36A] text-black":""}`}>{n?`${n}★`:"All"}</button>)}</div></div>
    {error&&<div className="mt-4"><p role="alert" className="text-sm text-red-200">{error}</p>{!report&&<button type="button" className={`${button} mt-3`} onClick={()=>{setError("");setLoading(true);setReload(r=>r+1)}}>Retry</button>}</div>}
    {loading?<p role="status" className="mt-6 flex items-center gap-2 text-sm text-zinc-400"><span className="h-4 w-4 animate-spin rounded-full border-2 border-[#D8C36A]/30 border-t-[#D8C36A]"/>Loading reviews...</p>:report&&<>
      <div className="mt-6 grid grid-cols-2 gap-5 border-y border-white/10 py-5"><div><p className="text-sm text-zinc-400">Reviews received</p><p className="mt-1 text-2xl font-semibold">{report.total}</p></div><div><p className="text-sm text-zinc-400">{reviewCategories[report.category]} average</p><p className="mt-1 text-2xl font-semibold text-[#D8C36A]">{score(report.average)}</p></div></div>
      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">{report.categories.map(c=><div key={c.label} className="min-w-0 rounded-xl border border-white/10 px-4 py-3"><p className="text-xs text-zinc-400">{c.label}</p><p className="mt-1 text-lg font-semibold">{score(c.average)}</p><p className="mt-1 text-xs text-zinc-500">{c.count} scores</p></div>)}</div>
      <div className="mt-5"><h3 className="font-semibold">Star ratings</h3><div className="mt-3 space-y-3">{report.distribution.map((r)=><div key={r.rating} className="grid grid-cols-[3.5rem_1fr_6rem] items-center gap-2 text-sm"><span>{r.rating} stars</span><div className="h-2 rounded-full bg-white/10"><div className="h-2 rounded-full bg-[#D8C36A]" style={{width:`${r.percentage*100}%`}}/></div><span className="text-right text-zinc-300">{r.count} · {(r.percentage*100).toFixed(1)}%</span></div>)}</div></div>
      <div className="mt-7 grid gap-6 border-t border-white/10 pt-5 md:grid-cols-2">{[["Recurring positives",report.positives],["Recurring complaints",report.complaints]].map(([title,items])=><div key={title as string}><h3 className="font-semibold">{title as string}</h3><ul className="mt-3 space-y-2 text-sm text-zinc-300">{(items as Report["positives"]).length?(items as Report["positives"]).map((t)=><li key={t.label}>{t.label} · {t.count} reviews</li>):<li>No theme repeated in at least two reviews.</li>}</ul></div>)}</div>
      <p className="mt-5 text-xs text-zinc-500">All publication states included. Missing scores excluded. As of {new Intl.DateTimeFormat("en-ZA",{timeZone:"Africa/Johannesburg",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(report.asOf))} SAST.</p>
      <SecondaryInformation key={`${query}:${report.asOf}`} query={`${query}&${new URLSearchParams({asOf:report.asOf})}`} onOpenReview={onOpenReview}/>
    </>}
  </div>;
}
