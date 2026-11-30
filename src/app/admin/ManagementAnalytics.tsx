"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyticsTimezone,
  defaultManagementAnalyticsFilters,
  filtersToSearchParams,
  getManagementForecastAttention,
  selectManagementForecastRows,
  type ManagementAnalyticsFilters,
  type ManagementAnalyticsShow,
  type ManagementAnalyticsSummary,
  type ManagementForecastScope,
  weekdayNames,
} from "@/lib/managementAnalytics";
import type { SalesPerformanceRow } from "@/lib/salesPerformanceCalendar";
import {
  dailyAnalyticsSeriesStart,
  type DailyAnalyticsVenue,
} from "@/lib/dailyAnalytics";
import { fetchSupabaseApi } from "@/lib/supabase/apiClient";
import { getAdminAuthSession } from "@/lib/supabase/auth";
import ZingaraDatePicker from "./ZingaraDatePicker";
import ReviewAnalyticsPanel from "./ReviewAnalyticsPanel";
import WebsiteConversionPanel from "./WebsiteConversionPanel";
import SalesPerformanceCalendar from "./SalesPerformanceCalendar";
import TicketSalesReport from "./TicketSalesReport";

const BookingFailureRecoveryPanel = dynamic(
  () => import("./BookingFailureRecoveryPanel"),
);

const money = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
const integer = new Intl.NumberFormat("en-ZA", { maximumFractionDigits: 0 });
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
const analyticsFiltersSessionStorageKey = "zingara-admin-management-analytics-filters";

type DailyAnalyticsPreview = {
  dayNumber: number;
  filename: string;
  reportDate: string;
  venue: DailyAnalyticsVenue;
  summary: {
    grossValue: number;
    guests: number;
    outstanding: number;
    totalBookings: number;
  };
  payments: {
    successfulApplied: number;
  };
};

function restoreFilters(value: string | null): ManagementAnalyticsFilters {
  if (!value) return defaultManagementAnalyticsFilters;

  try {
    const stored = JSON.parse(value) as Partial<ManagementAnalyticsFilters>;
    const restored = { ...defaultManagementAnalyticsFilters };
    const stringKeys = Object.keys(restored).filter(
      (key) => key !== "dayOfWeek",
    ) as Array<Exclude<keyof ManagementAnalyticsFilters, "dayOfWeek">>;

    for (const key of stringKeys) {
      if (typeof stored[key] === "string") {
        restored[key] = stored[key] as never;
      }
    }
    restored.dayOfWeek = Array.isArray(stored.dayOfWeek)
      ? stored.dayOfWeek.filter(
          (day): day is number => Number.isInteger(day) && day >= 0 && day <= 6,
        )
      : [];
    return restored;
  } catch {
    return defaultManagementAnalyticsFilters;
  }
}

function dateKey(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: analyticsTimezone }).format(date);
}

function dateOffset(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

function forecastDate(value: string) {
  return new Date(`${value}T12:00:00+02:00`).toLocaleDateString("en-ZA", {
    day: "2-digit",
    month: "short",
    timeZone: analyticsTimezone,
    year: "numeric",
  });
}

function forecastVenue(venue: "cape-town" | "johannesburg") {
  return venue === "cape-town" ? "CPT" : "JHB";
}

function completedDailyReportDates() {
  const dates = new Set<string>();
  const lastDate = dateOffset(-1);
  const current = new Date(`${dailyAnalyticsSeriesStart}T12:00:00+02:00`);
  while (dateKey(current) <= lastDate) {
    dates.add(dateKey(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

function DailyAnalyticsReportPanel() {
  const [reportDate, setReportDate] = useState(dateOffset(-1));
  const [venue, setVenue] = useState<DailyAnalyticsVenue>("all");
  const [preview, setPreview] = useState<DailyAnalyticsPreview | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<
    "idle" | "generating" | "ready" | "downloading"
  >("idle");
  const availableDates = useMemo(() => completedDailyReportDates(), []);
  const requestVersion = useRef(0);
  const busy = status === "generating" || status === "downloading";

  async function generatePreview() {
    const version = ++requestVersion.current;
    setStatus("generating");
    setError("");
    setPreview(null);
    try {
      const response = await fetchSupabaseApi<{ report: DailyAnalyticsPreview }>(
        `/api/admin/analytics/daily?date=${encodeURIComponent(reportDate)}&venue=${encodeURIComponent(venue)}&format=json`,
        { cache: "no-store" },
      );
      if (version !== requestVersion.current) return;
      setPreview(response.report);
      setStatus("ready");
    } catch (reportError) {
      if (version !== requestVersion.current) return;
      setError(
        reportError instanceof Error
          ? reportError.message
          : "The Daily Analytics report could not be generated.",
      );
      setStatus("idle");
    }
  }

  async function downloadWorkbook() {
    setStatus("downloading");
    setError("");
    try {
      const auth = await getAdminAuthSession();
      if (!auth) throw new Error("Your Admin session has expired. Please sign in again.");
      const response = await fetch(
        `/api/admin/analytics/daily?date=${encodeURIComponent(reportDate)}&venue=${encodeURIComponent(venue)}&format=xlsx`,
        {
          cache: "no-store",
          headers: { Authorization: `Bearer ${auth.session.access_token}` },
        },
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          payload.error ?? "The Daily Analytics workbook could not be downloaded.",
        );
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = preview?.filename ?? `Zingara_Daily_Analytics_${reportDate}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(href);
      setStatus("ready");
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "The Daily Analytics workbook could not be downloaded.",
      );
      setStatus(preview ? "ready" : "idle");
    }
  }

  function changeDate(value: string) {
    requestVersion.current += 1;
    setReportDate(value);
    setPreview(null);
    setError("");
    setStatus("idle");
  }

  function changeVenue(value: DailyAnalyticsVenue) {
    requestVersion.current += 1;
    setVenue(value);
    setPreview(null);
    setError("");
    setStatus("idle");
  }

  return (
    <section
      aria-labelledby="daily-analytics-report-title"
      className="border-y border-[#D8C36A]/25 py-5"
    >
      <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#D8C36A]">
            Daily Analytics Report
          </p>
          <h3 id="daily-analytics-report-title" className="zingara-heading mt-2 text-2xl font-bold">
            Established Daily Workbook
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
            Generate the five-sheet end-of-day report for a completed date in the established Day 1 onward series.
          </p>
        </div>
        <div className="grid w-full gap-3 sm:grid-cols-2 xl:w-auto xl:grid-cols-[minmax(0,18rem)_minmax(0,12rem)_auto_auto]">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-zinc-400">
              Reporting Date
            </p>
            <ZingaraDatePicker
              align="right"
              availableDates={availableDates}
              label="Daily Analytics reporting date"
              onChange={changeDate}
              placeholder="Select reporting date"
              value={reportDate}
            />
          </div>
          <label className="block">
            <span className="mb-2 block text-xs font-semibold uppercase tracking-[0.12em] text-zinc-400">
              Venue
            </span>
            <select
              aria-label="Daily Analytics venue"
              className="h-11 w-full rounded-lg border border-white/15 bg-black px-3 text-sm font-medium text-white outline-none transition focus:border-[#D8C36A] focus:ring-2 focus:ring-[#D8C36A]/25"
              disabled={busy}
              onChange={(event) => changeVenue(event.target.value as DailyAnalyticsVenue)}
              value={venue}
            >
              <option value="all">All Venues</option>
              <option value="cape-town">Cape Town</option>
              <option value="johannesburg">Johannesburg</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy || !reportDate}
            onClick={() => void generatePreview()}
            className="h-11 self-end rounded-full border border-[#D8C36A]/55 px-5 text-xs font-bold uppercase tracking-[0.12em] text-[#F2D66C] transition hover:border-[#F2D66C] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {status === "generating" ? "Generating..." : "Generate Report"}
          </button>
          <button
            type="button"
            disabled={busy || !preview}
            onClick={() => void downloadWorkbook()}
            className="h-11 self-end rounded-full bg-[#D8C36A] px-5 text-xs font-bold uppercase tracking-[0.12em] text-black transition hover:bg-[#F2D66C] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {status === "downloading" ? "Preparing Excel..." : "Download Excel"}
          </button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-4 border-l-2 border-red-300 px-3 text-sm text-red-200">
          {error}
        </p>
      ) : null}
      {preview ? (
        <div className="mt-5 grid gap-3 border-t border-white/10 pt-5 sm:grid-cols-2 lg:grid-cols-5">
          <Metric label="Bookings" value={integer.format(preview.summary.totalBookings)} />
          <Metric label="Guests" value={integer.format(preview.summary.guests)} />
          <Metric label="Gross Value" value={money.format(preview.summary.grossValue)} />
          <Metric label="Paid" value={money.format(preview.payments.successfulApplied)} emphasis />
          <Metric label="Outstanding" value={money.format(preview.summary.outstanding)} />
        </div>
      ) : null}
    </section>
  );
}

function Metric({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className={`border-l-2 px-4 py-3 ${emphasis ? "border-[#D8C36A] bg-[#D8C36A]/8" : "border-white/15"}`}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">{label}</p>
      <p className={`mt-1 text-xl font-bold ${emphasis ? "text-[#F2D66C]" : "text-white"}`}>{value}</p>
    </div>
  );
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-400">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-white/15 bg-black px-3 text-sm font-medium normal-case tracking-normal text-white focus:border-[#D8C36A] focus:outline-none">
        {children}
      </select>
    </label>
  );
}

type AnalyticsSectionId =
  | "booking-failures"
  | "sales-performance"
  | "filters"
  | "website-conversion"
  | "guest-reviews"
  | "booking-activity"
  | "performance-demand"
  | "day-of-week"
  | "midweek-weekend"
  | "performance-month"
  | "lead-time"
  | "seating-demand"
  | "payment-analytics"
  | "management-highlights";

function AnalyticsSection({
  children,
  description,
  id,
  isOpen,
  onToggle,
  title,
}: {
  children: React.ReactNode;
  description?: string;
  id: AnalyticsSectionId;
  isOpen: boolean;
  onToggle: (id: AnalyticsSectionId) => void;
  title: string;
}) {
  const contentId = `analytics-section-${id}`;
  return (
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-black/30">
      <button
        type="button"
        onClick={() => onToggle(id)}
        aria-controls={contentId}
        aria-expanded={isOpen}
        className="flex min-h-16 w-full items-center justify-between gap-4 px-4 py-4 text-left transition hover:bg-white/[0.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D8C36A] sm:px-5"
      >
        <span className="min-w-0">
          <span className="block text-xs font-bold uppercase tracking-[0.18em] text-[#D8C36A]">{title}</span>
          {description ? <span className="mt-1 block text-sm leading-5 text-zinc-500">{description}</span> : null}
        </span>
        <span aria-hidden="true" className={`shrink-0 text-xl text-[#D8C36A] transition-transform ${isOpen ? "rotate-180" : ""}`}>⌄</span>
      </button>
      {isOpen ? <div id={contentId} className="border-t border-white/10 px-4 py-5 sm:px-5">{children}</div> : null}
    </section>
  );
}

export default function ManagementAnalytics({
  onOpenReview,
  permittedLocations,
}: {
  onOpenReview?: (reviewId: string, status: string) => void;
  permittedLocations: ("cape-town" | "johannesburg")[];
}) {
  const [analytics, setAnalytics] = useState<ManagementAnalyticsSummary | null>(null);
  const [analyticsAsOf, setAnalyticsAsOf] = useState("");
  const [analyticsShows, setAnalyticsShows] = useState<ManagementAnalyticsShow[]>([]);
  const [salesPerformance, setSalesPerformance] = useState<SalesPerformanceRow[]>([]);
  const [filters, setFilters] = useState<ManagementAnalyticsFilters>(defaultManagementAnalyticsFilters);
  const [filtersLoaded, setFiltersLoaded] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<"date" | "guests" | "occupancy" | "bookingValue">("date");
  const [performanceView, setPerformanceView] = useState<"detailed" | "management">("management");
  const [forecastScope, setForecastScope] = useState<ManagementForecastScope>("future");
  const [forecastDownloadState, setForecastDownloadState] = useState<
    "idle" | "downloading" | "error"
  >("idle");
  const [openSections, setOpenSections] = useState<AnalyticsSectionId[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("report") === "sales-performance") {
        setOpenSections(["sales-performance"]);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters(
        restoreFilters(sessionStorage.getItem(analyticsFiltersSessionStorageKey)),
      );
      setFiltersLoaded(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!filtersLoaded) return;
    sessionStorage.setItem(
      analyticsFiltersSessionStorageKey,
      JSON.stringify(filters),
    );
  }, [filters, filtersLoaded]);

  const load = async () => {
    setLoading(true); setError("");
    try {
      const params = filtersToSearchParams(filters);
      const body = await fetchSupabaseApi<{
        analytics: ManagementAnalyticsSummary;
        asOf: string;
        salesPerformance: SalesPerformanceRow[];
        shows: ManagementAnalyticsShow[];
      }>(`/api/admin/analytics/management?${params.toString()}`);
      setAnalytics(body.analytics);
      setAnalyticsAsOf(body.asOf);
      setSalesPerformance(body.salesPerformance);
      setAnalyticsShows(body.shows);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Management analytics could not be loaded.");
    } finally { setLoading(false); }
  };

  useEffect(() => {
    if (!filtersLoaded) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const params = filtersToSearchParams(filters);
      void fetchSupabaseApi<{
        analytics: ManagementAnalyticsSummary;
        asOf: string;
        salesPerformance: SalesPerformanceRow[];
        shows: ManagementAnalyticsShow[];
      }>(`/api/admin/analytics/management?${params.toString()}`)
        .then((body) => {
          if (!active) return;
          setAnalytics(body.analytics);
          setAnalyticsAsOf(body.asOf);
          setSalesPerformance(body.salesPerformance);
          setAnalyticsShows(body.shows);
        })
        .catch((loadError: unknown) => {
          if (active) setError(loadError instanceof Error ? loadError.message : "Management analytics could not be loaded.");
        })
        .finally(() => { if (active) setLoading(false); });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [filters, filtersLoaded]);
  const performanceOptions = useMemo(
    () =>
      analyticsShows
        .filter((show) => filters.venue === "all" || show.venue === filters.venue)
        .sort((left, right) =>
          `${right.date}${right.time}`.localeCompare(`${left.date}${left.time}`),
        ),
    [analyticsShows, filters.venue],
  );
  const demandRows = useMemo(() => {
    if (!analytics) return [];
    return [...analytics.performanceDemand].sort((left, right) => sort === "date"
      ? `${left.date}${left.showTime}`.localeCompare(`${right.date}${right.showTime}`)
      : right[sort] - left[sort]);
  }, [analytics, sort]);
  const forecastRows = useMemo(
    () =>
      analytics
        ? selectManagementForecastRows(
            analytics.performanceDemand,
            analyticsAsOf || new Date().toISOString(),
            forecastScope,
          )
        : [],
    [analytics, analyticsAsOf, forecastScope],
  );
  const maxTrendGuests = Math.max(1, ...demandRows.map((row) => row.guests));
  const update = <Key extends keyof ManagementAnalyticsFilters>(key: Key, value: ManagementAnalyticsFilters[Key]) => setFilters((current) => ({ ...current, [key]: value }));
  const changeVenue = (value: ManagementAnalyticsFilters["venue"]) =>
    setFilters((current) => ({ ...current, performanceId: "", venue: value }));
  const quickRange = (range: "today" | "yesterday" | "7" | "30" | "mtd") => {
    const today = dateOffset(0);
    const from = range === "today" ? today : range === "yesterday" ? dateOffset(-1) : range === "7" ? dateOffset(-6) : range === "30" ? dateOffset(-29) : `${today.slice(0, 7)}-01`;
    const to = range === "yesterday" ? from : today;
    setFilters((current) => ({ ...current, bookingCreatedFrom: from, bookingCreatedTo: to }));
  };
  const toggleSection = (sectionId: AnalyticsSectionId) => setOpenSections((current) =>
    current.includes(sectionId)
      ? current.filter((id) => id !== sectionId)
      : [...current, sectionId],
  );
  const sectionProps = (id: AnalyticsSectionId) => ({ id, isOpen: openSections.includes(id), onToggle: toggleSection });

  async function downloadManagementForecast() {
    setForecastDownloadState("downloading");
    try {
      const auth = await getAdminAuthSession();
      if (!auth) throw new Error("Your Admin session has expired. Please sign in again.");
      const params = filtersToSearchParams(filters);
      params.set("view", "management-forecast");
      params.set("scope", forecastScope);
      const response = await fetch(
        `/api/admin/analytics/management/export?${params.toString()}`,
        {
          cache: "no-store",
          headers: { Authorization: `Bearer ${auth.session.access_token}` },
        },
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          payload.error ?? "The Management Forecast workbook could not be downloaded.",
        );
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const filename =
        disposition.match(/filename="([^"]+)"/)?.[1] ??
        "Zingara_Management_Forecast.xlsx";
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(href);
      setForecastDownloadState("idle");
    } catch (downloadError) {
      console.error("[Zingara Analytics] Management Forecast download failed", downloadError);
      setForecastDownloadState("error");
    }
  }

  if (loading && !analytics) return <section className="mb-8 border-y border-[#D8C36A]/25 py-12 text-center text-zinc-400" aria-busy="true">Loading Management Analytics...</section>;
  if (error || !analytics) return <section className="mb-8 border-y border-red-300/25 py-10 text-center"><p className="text-red-200">{error || "Management analytics could not be loaded."}</p><button type="button" onClick={() => void load()} className="mt-4 rounded-full border border-white/20 px-5 py-2 text-sm font-semibold">Retry</button></section>;

  const core = analytics.core;
  const activeFilterCount = [
    filters.bookingCreatedFrom,
    filters.bookingCreatedTo,
    filters.performanceFrom,
    filters.performanceId,
    filters.performanceTo,
    filters.reviewSubmittedFrom,
    filters.reviewSubmittedTo,
    filters.seatingZone !== "all" ? filters.seatingZone : "",
    filters.bookingType !== "all" ? filters.bookingType : "",
    filters.bookingStatus !== "all" ? filters.bookingStatus : "",
    filters.paymentStatus !== "all" ? filters.paymentStatus : "",
    filters.source !== "all" ? filters.source : "",
    filters.venue !== "all" ? filters.venue : "",
    filters.dayOfWeek.length > 0 ? "weekday" : "",
  ].filter(Boolean).length;
  const showMonth = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="mb-10 space-y-9 text-white">
      <DailyAnalyticsReportPanel />

      <AnalyticsSection
        {...sectionProps("filters")}
        title="Filters"
        description={activeFilterCount > 0 ? `${activeFilterCount} active filter${activeFilterCount === 1 ? "" : "s"}` : "Optional date, venue, booking and performance filters."}
      >
        <div className="mt-3 flex flex-wrap gap-2">{[["Today", "today"], ["Yesterday", "yesterday"], ["Last 7 Days", "7"], ["Last 30 Days", "30"], ["Month To Date", "mtd"]].map(([label, value]) => <button key={value} type="button" onClick={() => quickRange(value as "today" | "yesterday" | "7" | "30" | "mtd")} className="rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase text-zinc-300 hover:border-[#D8C36A]/60 hover:text-white">{label}</button>)}<button type="button" onClick={() => setFilters(defaultManagementAnalyticsFilters)} className="rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase text-zinc-500 hover:text-white">Clear</button></div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <FilterSelect label="Venue" value={filters.venue} onChange={(value) => changeVenue(value as ManagementAnalyticsFilters["venue"])}><option value="all">All venues</option><option value="cape-town">Cape Town</option><option value="johannesburg">Johannesburg</option></FilterSelect>
          <FilterSelect label="Performance" value={filters.performanceId} onChange={(value) => update("performanceId", value)}><option value="">All Performances</option>{performanceOptions.map((show) => <option key={show.id} value={show.id}>{show.date} · {show.venue === "johannesburg" ? "Johannesburg" : "Cape Town"} · {show.time.slice(0, 5)}</option>)}</FilterSelect>
          {([
            ["Booking Created From", "bookingCreatedFrom"], ["Booking Created To", "bookingCreatedTo"],
            ["Performance From", "performanceFrom"], ["Performance To", "performanceTo"],
            ["Review Submitted From", "reviewSubmittedFrom"], ["Review Submitted To", "reviewSubmittedTo"],
          ] as const).map(([label, key]) => <label key={key} className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-400">{label}<span className="mt-2 block"><ZingaraDatePicker label={label} placeholder="Select date" value={filters[key]} onChange={(value) => update(key, value)} /></span></label>)}
          <FilterSelect label="Seating Zone" value={filters.seatingZone} onChange={(value) => update("seatingZone", value)}><option value="all">All</option>{["Golden Circle", "Middle Ring", "Private Booths", "Royal Balcony"].map((zone) => <option key={zone}>{zone}</option>)}</FilterSelect>
          <FilterSelect label="Booking Type" value={filters.bookingType} onChange={(value) => update("bookingType", value as ManagementAnalyticsFilters["bookingType"])}><option value="all">All</option><option value="standard">Standard</option><option value="corporate">Corporate</option></FilterSelect>
          <FilterSelect label="Booking Status" value={filters.bookingStatus} onChange={(value) => update("bookingStatus", value)}><option value="all">All</option><option value="confirmed">Confirmed</option><option value="pending_payment">Pending Payment</option><option value="cancelled">Cancelled</option></FilterSelect>
          <FilterSelect label="Payment Status" value={filters.paymentStatus} onChange={(value) => update("paymentStatus", value)}><option value="all">All</option><option value="fully_paid">Fully Paid</option><option value="deposit_paid">Deposit Paid</option><option value="pending_payment">Pending Payment</option><option value="comp_vip">Complimentary</option></FilterSelect>
          <FilterSelect label="Booking Source" value={filters.source} onChange={(value) => update("source", value as ManagementAnalyticsFilters["source"])}><option value="all">All Genuine Activity</option><option value="public">Public Online</option><option value="staff">Staff / Manual</option><option value="corporate">Corporate</option><option value="imported">Imported Legacy</option></FilterSelect>
        </div>
        <div className="mt-4 flex flex-wrap gap-2" aria-label="Day of week filter">{weekdayOrder.map((day) => { const selected = filters.dayOfWeek.includes(day); return <button type="button" key={day} aria-pressed={selected} onClick={() => update("dayOfWeek", selected ? filters.dayOfWeek.filter((value) => value !== day) : [...filters.dayOfWeek, day])} className={`rounded-full border px-3 py-2 text-xs font-semibold ${selected ? "border-[#D8C36A] bg-[#D8C36A] text-black" : "border-white/15 text-zinc-400"}`}>{weekdayNames[day]}</button>; })}</div>
      </AnalyticsSection>

      <div className="space-y-4">
        <AnalyticsSection
          {...sectionProps("sales-performance")}
          title="Sales & Performance"
          description="Ticket sales plus the month-at-a-time performance, occupancy and sales view."
        >
          <TicketSalesReport />
          <div className="mt-6 border-t border-white/10 pt-6">
            <SalesPerformanceCalendar asOf={analyticsAsOf} rows={salesPerformance} />
          </div>
        </AnalyticsSection>
        <AnalyticsSection
          {...sectionProps("website-conversion")}
          title="Website & Booking Conversion"
          description="Anonymous website visits, booking steps and completed public online bookings."
        >
          <WebsiteConversionPanel
            from={filters.bookingCreatedFrom}
            to={filters.bookingCreatedTo}
            venue={filters.venue}
          />
        </AnalyticsSection>
        <AnalyticsSection
          {...sectionProps("booking-failures")}
          title="Booking Failures & Recovery"
          description="Blocked public booking journeys, recovery outcomes and potential booking value."
        >
          {openSections.includes("booking-failures") ? <BookingFailureRecoveryPanel /> : null}
        </AnalyticsSection>
        <AnalyticsSection
          {...sectionProps("guest-reviews")}
          title="Guest Reviews & Experience"
          description="Monthly guest ratings and feedback."
        >
          <ReviewAnalyticsPanel permittedLocations={permittedLocations} onOpenReview={onOpenReview} />
        </AnalyticsSection>
        <AnalyticsSection {...sectionProps("booking-activity")} title="Booking Activity" description="Genuine acquisition, booking value, guests and customer activity.">
          <div className="grid grid-cols-2 gap-y-3 md:grid-cols-3 xl:grid-cols-6"><Metric label="Bookings" value={integer.format(core.bookings)} emphasis /><Metric label="Guests" value={integer.format(core.guests)} emphasis /><Metric label="Booking Value" value={money.format(core.bookingValue)} emphasis /><Metric label="Amount Paid" value={money.format(core.amountPaid)} /><Metric label="Outstanding" value={money.format(core.outstanding)} /><Metric label="Average Booking" value={money.format(core.averageBookingValue)} /><Metric label="Average Party" value={core.averagePartySize.toFixed(2)} /><Metric label="Confirmed" value={integer.format(core.confirmed)} /><Metric label="Pending Payment" value={integer.format(core.pendingPayment)} /><Metric label="Cancelled" value={integer.format(core.cancelled)} /><Metric label="Deposits" value={integer.format(analytics.payments.deposits)} /><Metric label="Full Payments" value={integer.format(analytics.payments.fullPayments)} /><Metric label="Complimentary" value={integer.format(core.complimentaryBookings)} /><Metric label="Corporate" value={integer.format(core.corporateBookings)} /><Metric label="New Customers" value={integer.format(core.newCustomers)} /><Metric label="Returning" value={integer.format(core.returningCustomers)} /></div>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("performance-demand")} title="Forward Forecast" description="Current performance demand, guest counts and payment position.">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="inline-flex w-full rounded-lg border border-white/15 bg-black p-1 sm:w-auto" aria-label="Forecast view">
              {(["management", "detailed"] as const).map((view) => (
                <button key={view} type="button" aria-pressed={performanceView === view} onClick={() => setPerformanceView(view)} className={`min-h-10 flex-1 rounded-md px-4 text-xs font-bold uppercase tracking-[0.1em] transition sm:flex-none ${performanceView === view ? "bg-[#D8C36A] text-black" : "text-zinc-400 hover:text-white"}`}>{view === "management" ? "Management" : "Detailed"}</button>
              ))}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="text-xs font-semibold uppercase tracking-[0.1em] text-zinc-500">Venue<select aria-label="Forward Forecast venue" value={filters.venue} onChange={(event) => changeVenue(event.target.value as ManagementAnalyticsFilters["venue"])} className="mt-1 h-10 w-full rounded-lg border border-white/15 bg-black px-3 text-sm font-medium normal-case tracking-normal text-white sm:ml-2 sm:mt-0 sm:w-auto"><option value="all">All venues</option><option value="cape-town">Cape Town</option><option value="johannesburg">Johannesburg</option></select></label>
              {performanceView === "management" ? (
                <>
                <label className="text-xs font-semibold uppercase tracking-[0.1em] text-zinc-500">Show scope<select value={forecastScope} onChange={(event) => setForecastScope(event.target.value as ManagementForecastScope)} className="mt-1 h-10 w-full rounded-lg border border-white/15 bg-black px-3 text-sm font-medium normal-case tracking-normal text-white sm:ml-2 sm:mt-0 sm:w-auto"><option value="future">Current & future</option><option value="all">All matching dates</option></select></label>
                <button type="button" onClick={() => void downloadManagementForecast()} disabled={forecastDownloadState === "downloading"} className="min-h-10 rounded-full bg-[#D8C36A] px-5 text-xs font-bold uppercase tracking-[0.1em] text-black transition hover:bg-[#F2D66C] disabled:cursor-not-allowed disabled:opacity-50">{forecastDownloadState === "downloading" ? "Preparing Excel..." : "Download Excel"}</button>
                </>
              ) : (
                <label className="text-xs font-semibold uppercase tracking-[0.1em] text-zinc-500">Sort by<select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="mt-1 h-10 w-full rounded-lg border border-white/15 bg-black px-3 text-sm font-medium normal-case tracking-normal text-white sm:ml-2 sm:mt-0 sm:w-auto"><option value="date">Date</option><option value="guests">Guests</option><option value="occupancy">Occupancy</option><option value="bookingValue">Booking Value</option></select></label>
              )}
            </div>
          </div>
          {forecastDownloadState === "error" ? <p role="alert" className="mt-3 text-sm text-red-200">The Management Forecast workbook could not be downloaded. Check your connection and try again.</p> : null}
          {performanceView === "management" ? (
            <>
              <p className="mt-3 text-xs text-zinc-500">Confirmed, Deposit-paid, Fully-paid and Complimentary are booking counts. Attention marks only performances where guests booked exceed approved capacity.</p>
              <div className="mt-4 hidden max-h-[32rem] overflow-auto rounded-lg border border-white/10 xl:block"><table className="min-w-[1320px] w-full text-left text-sm"><thead className="sticky top-0 bg-[#17140e] text-xs uppercase text-[#D8C36A]"><tr>{[{ short: "Date" }, { short: "Venue" }, { short: "Guests Booked" }, { short: "GC", full: "Golden Circle" }, { short: "MR", full: "Middle Ring" }, { short: "PB", full: "Private Booths" }, { short: "RB", full: "Royal Balcony" }, { short: "Occupancy %" }, { short: "Amount Paid" }, { short: "Confirmed" }, { short: "Deposit-Paid" }, { short: "Fully-Paid" }, { short: "Complimentary" }, { short: "Attention" }].map((heading) => <th key={heading.short} className="px-3 py-3" title={heading.full} aria-label={heading.full ?? heading.short}>{heading.short}</th>)}</tr></thead><tbody>{forecastRows.map((row) => { const attention = getManagementForecastAttention(row); return <tr key={row.id} className="border-t border-white/8"><td className="px-3 py-3 font-semibold">{forecastDate(row.date)}</td><td className="px-3 py-3">{forecastVenue(row.venue)}</td><td className="px-3 py-3">{row.guests}</td><td className="px-3 py-3">{row.zoneGuests.gc}</td><td className="px-3 py-3">{row.zoneGuests.mr}</td><td className="px-3 py-3">{row.zoneGuests.pb}</td><td className="px-3 py-3">{row.zoneGuests.rb}</td><td className="px-3 py-3 font-semibold text-[#F2D66C]">{row.occupancy.toFixed(1)}%</td><td className="px-3 py-3">{money.format(row.amountPaid)}</td><td className="px-3 py-3">{row.confirmed}</td><td className="px-3 py-3">{row.depositPaid}</td><td className="px-3 py-3">{row.fullyPaid}</td><td className="px-3 py-3">{row.complimentary}</td><td className={`px-3 py-3 ${attention ? "font-semibold text-amber-200" : "text-zinc-600"}`}>{attention || "—"}</td></tr>; })}</tbody></table></div>
              <div className="mt-4 grid gap-3 xl:hidden">{forecastRows.map((row) => { const attention = getManagementForecastAttention(row); return <article key={row.id} className="rounded-lg border border-white/10 bg-black/25 p-4"><div className="flex items-start justify-between gap-4"><div><p className="font-semibold text-white">{forecastDate(row.date)}</p><p className="mt-1 text-sm text-zinc-400">{forecastVenue(row.venue)} · {row.guests} guests booked</p></div><p className="shrink-0 font-semibold text-[#F2D66C]">{row.occupancy.toFixed(1)}%</p></div><p className="mt-3 text-sm text-zinc-300" aria-label={`Golden Circle ${row.zoneGuests.gc}, Middle Ring ${row.zoneGuests.mr}, Private Booths ${row.zoneGuests.pb}, Royal Balcony ${row.zoneGuests.rb}`}><abbr title="Golden Circle" className="no-underline">GC</abbr> {row.zoneGuests.gc} · <abbr title="Middle Ring" className="no-underline">MR</abbr> {row.zoneGuests.mr} · <abbr title="Private Booths" className="no-underline">PB</abbr> {row.zoneGuests.pb} · <abbr title="Royal Balcony" className="no-underline">RB</abbr> {row.zoneGuests.rb}</p><dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3"><div><dt className="text-xs uppercase text-zinc-500">Amount Paid</dt><dd className="mt-1 font-semibold">{money.format(row.amountPaid)}</dd></div><div><dt className="text-xs uppercase text-zinc-500">Confirmed</dt><dd className="mt-1">{row.confirmed}</dd></div><div><dt className="text-xs uppercase text-zinc-500">Deposit-Paid</dt><dd className="mt-1">{row.depositPaid}</dd></div><div><dt className="text-xs uppercase text-zinc-500">Fully-Paid</dt><dd className="mt-1">{row.fullyPaid}</dd></div><div><dt className="text-xs uppercase text-zinc-500">Complimentary</dt><dd className="mt-1">{row.complimentary}</dd></div><div><dt className="text-xs uppercase text-zinc-500">Attention</dt><dd className={`mt-1 ${attention ? "font-semibold text-amber-200" : "text-zinc-500"}`}>{attention || "—"}</dd></div></dl></article>; })}</div>
              {forecastRows.length === 0 ? <p className="mt-4 rounded-lg border border-white/10 px-4 py-6 text-center text-sm text-zinc-400">No performances match the selected filters.</p> : null}
            </>
          ) : (
            <>
              <div className="mt-4 max-h-[32rem] overflow-auto rounded-lg border border-white/10"><table className="min-w-[980px] w-full text-left text-sm"><thead className="sticky top-0 bg-[#17140e] text-xs uppercase text-[#D8C36A]"><tr>{["Date", "Day", "Venue", "Time", "Bookings", "Guests", "Value", "Paid", "Outstanding", "Capacity", "Occupancy"].map((heading) => <th key={heading} className="px-3 py-3">{heading}</th>)}</tr></thead><tbody>{demandRows.map((row) => <tr key={row.id} className="border-t border-white/8"><td className="px-3 py-3 font-semibold">{row.date}</td><td className="px-3 py-3">{row.dayOfWeek}</td><td className="px-3 py-3 capitalize">{row.venue.replace("-", " ")}</td><td className="px-3 py-3">{row.showTime}</td><td className="px-3 py-3">{row.bookings}</td><td className="px-3 py-3">{row.guests}</td><td className="px-3 py-3">{money.format(row.bookingValue)}</td><td className="px-3 py-3">{money.format(row.amountPaid)}</td><td className="px-3 py-3">{money.format(row.outstanding)}</td><td className="px-3 py-3">{row.capacity}</td><td className="px-3 py-3"><span className="font-semibold text-[#F2D66C]">{row.occupancy.toFixed(1)}%</span><span className="ml-2 text-xs text-zinc-500">{row.occupancyLabel}</span></td></tr>)}</tbody></table></div>
              {demandRows.length === 0 ? <p className="mt-4 rounded-lg border border-white/10 px-4 py-6 text-center text-sm text-zinc-400">No performances match these filters.</p> : null}
              <h4 className="mt-6 text-xs font-bold uppercase tracking-[0.16em] text-zinc-400">Guests / Bookings by Performance Date</h4><div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-2">{demandRows.filter((row) => row.bookings > 0).map((row) => <div key={`trend-${row.id}`} className="grid grid-cols-[6rem_1fr] items-center gap-3 text-xs sm:grid-cols-[7rem_1fr_auto]"><span className="text-zinc-400">{row.date}</span><div className="h-3 overflow-hidden rounded-full bg-white/8"><div className="h-full rounded-full bg-[#D8C36A]" style={{ width: `${Math.max(2, row.guests / maxTrendGuests * 100)}%` }} /></div><span className="col-span-2 text-right font-semibold sm:col-span-1 sm:w-24">{row.guests} guests · {row.bookings}</span></div>)}</div>
            </>
          )}
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("day-of-week")} title="Day of Week Performance" description="Tuesday remains visible as its own management planning category.">
          <div className="overflow-x-auto"><table className="min-w-[700px] w-full text-sm"><thead className="text-left text-xs uppercase text-zinc-500"><tr>{["Day", "Shows", "Bookings", "Guests", "Avg Guests/Show", "Avg Occupancy", "Value"].map((h) => <th className="pb-3" key={h}>{h}</th>)}</tr></thead><tbody>{weekdayOrder.map((index) => analytics.dayOfWeek.find((row) => row.dayIndex === index)!).map((row) => <tr key={row.day} className={`border-t ${row.day === "Tuesday" ? "border-[#D8C36A]/60 bg-[#D8C36A]/5" : "border-white/10"}`}><td className="py-3 font-semibold">{row.day}</td><td>{row.performances}</td><td>{row.bookings}</td><td>{row.guests}</td><td>{row.averageGuestsPerPerformance.toFixed(1)}</td><td>{row.averageOccupancy.toFixed(1)}%</td><td>{money.format(row.bookingValue)}</td></tr>)}</tbody></table></div>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("midweek-weekend")} title="Midweek vs Weekend" description="Midweek = Monday–Thursday · Weekend = Friday–Sunday">
          <div className="grid gap-4 sm:grid-cols-2">{analytics.midweekVsWeekend.map((row) => <div key={row.label} className="border-t border-[#D8C36A]/35 py-4"><p className="zingara-heading text-xl font-bold">{row.label}</p><p className="mt-3 text-3xl font-bold text-[#F2D66C]">{row.guests} guests</p><p className="mt-2 text-sm text-zinc-400">{row.performances} performances · {row.bookings} bookings</p><p className="mt-1 text-sm text-zinc-400">{row.averageGuestsPerPerformance.toFixed(1)} guests/show · {row.averageOccupancy.toFixed(1)}% occupancy</p><p className="mt-1 font-semibold">{money.format(row.bookingValue)}</p></div>)}</div>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("performance-month")} title="Performance Month / Season Demand" description="Inventory availability remains distinct from zero booking demand.">
          <div className="overflow-x-auto"><table className="min-w-[900px] w-full text-sm"><thead className="text-left text-xs uppercase text-zinc-500"><tr>{["Month", "Inventory", "Shows", "Bookings", "Guests", "Value", "Paid", "Outstanding", "Avg Guests/Show", "Avg Occupancy"].map((h) => <th className="pb-3" key={h}>{h}</th>)}</tr></thead><tbody>{analytics.performanceMonths.map((row) => <tr key={row.month} className="border-t border-white/10"><td className="py-3 font-semibold">{showMonth(row.month)}</td><td className={row.inventoryState === "No Inventory Available" ? "text-amber-200" : "text-zinc-400"}>{row.inventoryState}</td><td>{row.performancesAvailable}</td><td>{row.bookings}</td><td>{row.guests}</td><td>{money.format(row.bookingValue)}</td><td>{money.format(row.amountPaid)}</td><td>{money.format(row.outstanding)}</td><td>{row.averageGuestsPerPerformance.toFixed(1)}</td><td>{row.averageOccupancy.toFixed(1)}%</td></tr>)}</tbody></table></div>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("lead-time")} title="Booking Lead Time" description="How far ahead customers reserve performances.">
          <div className="grid grid-cols-2 gap-3"><Metric label="Average Days Ahead" value={analytics.leadTime.averageDaysAhead.toFixed(1)} /><Metric label="Median Days Ahead" value={analytics.leadTime.medianDaysAhead.toFixed(1)} /></div><div className="mt-4 space-y-2">{analytics.leadTime.buckets.map((row) => <div className="flex justify-between border-b border-white/10 py-2 text-sm" key={row.label}><span className="text-zinc-400">{row.label}</span><strong>{row.bookings}</strong></div>)}</div><p className="mt-3 text-xs text-zinc-500">Imported legacy rows are excluded from lead-time calculations.</p>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("seating-demand")} title="Seating Demand">
          <div className="space-y-3">{analytics.seatingDemand.map((row) => <div key={row.zone} className="border-b border-white/10 pb-3"><div className="flex justify-between"><strong>{row.zone}</strong><span className="text-[#F2D66C]">{(row.demandShare * 100).toFixed(1)}%</span></div><p className="mt-1 text-sm text-zinc-400">{row.bookings} bookings · {row.guests} guests · {money.format(row.bookingValue)}</p></div>)}</div>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("payment-analytics")} title="Payment Analytics" description="Ticket receipts remain separate from fees, gratuity and bar tabs.">
          <div className="grid grid-cols-2 gap-y-3"><Metric label="Successfully Paid" value={money.format(analytics.payments.successfullyPaid)} emphasis /><Metric label="Payment Count" value={integer.format(analytics.payments.successfulPaymentCount)} /><Metric label="Average Payment" value={money.format(analytics.payments.averageSuccessfulPayment)} /><Metric label="Full Payments" value={`${analytics.payments.fullPayments} · ${money.format(analytics.payments.fullPaymentValue)}`} /><Metric label="Deposits" value={`${analytics.payments.deposits} · ${money.format(analytics.payments.depositValue)}`} /><Metric label="Pending Checkouts" value={integer.format(analytics.payments.pendingCheckouts)} /></div>
        </AnalyticsSection>

        <AnalyticsSection {...sectionProps("management-highlights")} title="Management Highlights" description="Deterministic highlights from the selected dataset.">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5"><Metric label="Most Booked Day" value={analytics.highlights.mostBookedDayOfWeek?.day ?? "No data"} /><Metric label="Strongest Performance" value={analytics.highlights.strongestPerformance ? `${analytics.highlights.strongestPerformance.date} · ${analytics.highlights.strongestPerformance.guests} guests` : "No data"} /><Metric label="Highest Occupancy" value={analytics.highlights.highestOccupancy ? `${analytics.highlights.highestOccupancy.occupancy.toFixed(1)}%` : "No data"} /><Metric label="Popular Seating" value={analytics.highlights.mostPopularZone?.zone ?? "No data"} /><Metric label="Average Lead Time" value={`${analytics.leadTime.averageDaysAhead.toFixed(1)} days`} /></div>
        </AnalyticsSection>
      </div>
    </div>
  );
}
