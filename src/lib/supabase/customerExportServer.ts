import type { SupabaseClient } from "@supabase/supabase-js";
import { CustomerExportError, customerExportColumns, customerExportVenues, deduplicateMarketingCustomers, type CustomerExportOptions } from "../customerExport";
import { normalizeStaffLocation } from "../staffLocations";
import { getBookingExportType } from "../bookingsExport";
import { successfulPaymentStatuses } from "../bookingManagementPolicy";
import { toMoney } from "../bookingReconciliation";
import { resolveBookingOutstandingBalance } from "../paymentControls";

type Row = Record<string, unknown>;
const batchSize = 500;
const maxCustomers = 20000;
const maxBookings = 100000;
const text = (v: unknown) => typeof v === "string" ? v : "";
const amount = (v: unknown) => { const n = Number(v ?? 0); if (!Number.isFinite(n)) throw new CustomerExportError("A saved financial amount needs review.", 409); return toMoney(n); };
const relation = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null;
const clean = (v: unknown) => text(v).trim().replace(/\s+/g, " ");
const normalized = (v: unknown) => clean(v).normalize("NFKC").toLowerCase();
const companyKey = (v: unknown) => normalized(v).replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "");
const meaningfulCompany = (v: unknown) => !["", "-", "n/a", "none", "unknown", "not recorded", "mark"].includes(normalized(v));
const activeBooking = (b: Row) => !["cancelled", "refunded", "waitlisted"].includes(text(b.booking_status));
const metadata = (b: Row): Row => {
  try {
    const value = text(b.notes).startsWith("__zingara_booking_meta__:") ? JSON.parse(text(b.notes).slice("__zingara_booking_meta__:".length)) : {};
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }
  catch { return {}; }
};
const corporateBooking = (b: Row) => {
  if (getBookingExportType({ bookingOrigin: text(b.booking_origin), bookingSource: text(b.booking_source), corporateRequestId: text(b.corporate_request_id) }) === "Corporate") return true;
  const m = metadata(b);
  return m.source === "corporate-direct" || m.bookingOrigin === "corporate" ||
    (b.booking_origin === "data_import" && meaningfulCompany(b.company_name) && Boolean((m.importSource as Row)?.workbook));
};
type Entry = { customer: Row; bookings: Row[]; company: string; name: string; email: string; mobile: string };
const normalizedPhone = (value: string) => {
  const p = value.replace(/\D/g, "").replace(/^00/, "");
  return /^0[6-8]\d{8}$/.test(p) ? `27${p.slice(1)}` : /^[6-8]\d{8}$/.test(p) ? `27${p}` : p;
};

function deduplicateContacts(entries: Entry[]) {
  const result: Entry[] = [], identities = new Map<string, Entry>();
  for (const entry of entries) {
    const prefix = `${normalized(entry.company)}|${normalized(entry.name)}|`;
    const phone = normalizedPhone(entry.mobile);
    const keys = entry.name ? [/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email) ? `${prefix}email:${normalized(entry.email)}` : "", /^\d{9,15}$/.test(phone) ? `${prefix}phone:${phone}` : ""].filter(Boolean) : [];
    const matches = [...new Set(keys.map(k => identities.get(k)).filter((e): e is Entry => Boolean(e)))];
    const existing = matches.length === 1 ? matches[0] : undefined;
    if (existing && !(existing.email && entry.email && normalized(existing.email) !== normalized(entry.email))) {
      existing.bookings = [...new Map([...existing.bookings, ...entry.bookings].map(b => [text(b.id), b])).values()];
      existing.email ||= entry.email; existing.mobile ||= entry.mobile;
      for (const key of keys) identities.set(key, existing);
    } else {
      result.push(entry); for (const key of keys) if (!identities.has(key)) identities.set(key, entry);
    }
  }
  return result;
}

// Every relation is independently paginated: no PostgREST default-limit truncation.
async function pages(make: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, limit = maxBookings) {
  const rows: Row[] = [];
  for (let from = 0; ; from += batchSize) {
    const { data, error } = await make(from, from + batchSize - 1);
    if (error) throw error;
    const page = (data ?? []) as Row[]; rows.push(...page);
    if (rows.length > limit) throw new CustomerExportError("This export is too large. Narrow the filters and try again.", 413);
    if (page.length < batchSize) return rows;
  }
}

export async function loadCustomerExportRows(client: SupabaseClient, options: CustomerExportOptions, scope: string[]) {
  const venues = customerExportVenues(scope, options.venue);
  const scopes = options.scopes ?? ["all"];
  const allContacts = scopes.includes("all");
  const includeEnquiries = (allContacts || scopes.includes("enquiries")) && ["all", "corporate"].includes(options.kind);
  const globalContacts = options.venue === "all" && venues.length === 2;
  const selected = options.selectedIds && new Set(options.selectedIds);
  const ids: string[] = [];
  let expectedTotal: number | null = null;
  for (let page = 1; ; page++) {
    const { data, error } = await client.rpc("search_customer_crm_page", { p_search: options.search.trim(), p_archived: options.archived, p_page: page, p_page_size: batchSize });
    if (error) throw error;
    const total = Number(data?.total ?? 0);
    if (expectedTotal !== null && total !== expectedTotal) throw new CustomerExportError("Customers changed during export. Please retry.", 409);
    expectedTotal = total;
    if (total > maxCustomers) throw new CustomerExportError("More than 20,000 customers match. Narrow the customer filters.", 413);
    const pageIds = (data?.ids ?? []) as string[];
    ids.push(...pageIds.filter(id => !selected || selected.has(id)));
    if (page * batchSize >= total) break;
    if (pageIds.length !== batchSize) throw new CustomerExportError("The customer export batch is incomplete. Please retry.", 409);
  }
  const customers = new Map<string, Row>();
  const bookings = new Map<string, Row>();
  const buyoutIds = new Set<string>();
  const uniqueIds = [...new Set(ids)];
  if (!selected && uniqueIds.length !== expectedTotal) throw new CustomerExportError("Customers changed during export. Please retry.", 409);
  for (let i = 0; i < uniqueIds.length; i += batchSize) {
    const batch = uniqueIds.slice(i, i + batchSize);
    const profileFields = new Set(["id", "preferences", "first_name", "surname", "email", "mobile", "company_id"]);
    const fields: Partial<Record<typeof options.columns[number], string[]>> = {
      name: ["first_name", "surname"], email: ["email"], mobile: ["mobile"], company: ["company_id"],
      jobTitle: ["job_title"], createdAt: ["created_at"], vip: ["vip_status"], notes: ["relationship_notes"], dietary: ["dietary_requirements"],
    };
    for (const column of options.columns) for (const field of fields[column] ?? []) profileFields.add(field);
    if (options.marketing) profileFields.add("email");
    const customerRows = await pages((from, to) => client.from("customers")
      .select([...profileFields].join(","))
      .in("id", batch).is("merged_into_customer_id", null).order("id").range(from, to), maxCustomers);
    for (const c of customerRows) customers.set(text(c.id), c);
    const bookingRows = await pages((from, to) => client.from("bookings")
      .select(`id,customer_id,show_id,section,booking_origin,booking_source,corporate_request_id,payment_status,booking_status,guest_count,total_amount,amount_paid,balance_outstanding,shows!inner(date,venue)${options.kind === "corporate" || options.columns.includes("company") ? ",booking_reference,company_id,company_name,notes,updated_at" : ""}`)
      .in("customer_id", batch).order("id").range(from, to));
    for (const b of bookingRows) {
      const show = relation(b.shows); const venue = normalizeStaffLocation(text(show?.venue)); const date = text(show?.date);
      if (!venue || !venues.includes(venue) || (options.from && date < options.from) || (options.to && date > options.to)) continue;
      bookings.set(text(b.id), b);
    }
    if (bookings.size > maxBookings) throw new CustomerExportError("Too many bookings match. Narrow the performance dates.", 413);
  }
  const bookingIds = [...bookings.keys()];
  if (customers.size !== uniqueIds.length) throw new CustomerExportError("Customer profiles changed during export. Please retry.", 409);
  for (let i = 0; i < bookingIds.length; i += batchSize) {
    const rows = await pages((from, to) => client.from("corporate_buyouts").select("id,booking_id").in("booking_id", bookingIds.slice(i, i + batchSize)).order("id").range(from, to));
    for (const row of rows) buyoutIds.add(text(row.booking_id));
  }
  const kind = (b: Row) => buyoutIds.has(text(b.id)) || b.section === "Full Show Buyout" ? "buyout" :
    b.payment_status === "comp_vip" ? "comp" : corporateBooking(b) ? "corporate" : "standard";
  const matchesBooking = (b: Row) =>
    (options.kind === "all" || (options.kind === "corporate" ? corporateBooking(b) || kind(b) === "buyout" : kind(b) === options.kind)) &&
    (allContacts || (scopes.includes("booked") && activeBooking(b)) ||
      (scopes.includes("pending") && ["new", "pending", "pending_payment"].includes(text(b.booking_status))) ||
      (scopes.includes("cancelled") && ["cancelled", "refunded"].includes(text(b.booking_status))));
  const links: Row[] = [];
  if (options.columns.includes("company") || (options.kind === "corporate" && allContacts)) {
    const includesProfiles = allContacts && globalContacts && !options.from && !options.to && ["all", "corporate"].includes(options.kind);
    const linkIds = includesProfiles ? uniqueIds : [...new Set([...bookings.values()].filter(matchesBooking).map(b => text(b.customer_id)))];
    // The small global association catalogue avoids one empty lookup per CRM batch.
    if (includesProfiles && linkIds.length > batchSize) {
      links.push(...(await pages((from, to) => client.from("customer_company_associations").select("id,customer_id,company_id").is("removed_at", null).order("id").range(from, to)))
        .filter(link => customers.has(text(link.customer_id))));
    } else for (let i = 0; i < linkIds.length; i += batchSize) links.push(...await pages((from, to) => client.from("customer_company_associations").select("id,customer_id,company_id").in("customer_id", linkIds.slice(i, i + batchSize)).is("removed_at", null).order("id").range(from, to)));
  }
  const corporateCustomerIds = new Set([...customers.values()].filter(c => c.company_id).map(c => text(c.id)));
  for (const link of links) corporateCustomerIds.add(text(link.customer_id));
  const enquiries: Row[] = [];
  if (includeEnquiries && globalContacts) {
    const candidates = await pages((from, to) => client.from("corporate_requests")
      .select("id,contact_customer_id,company_id,company_name,contact_name,contact_number,email,preferred_event_date,archived_at,created_at,linked_booking_id,linked_booking_reference")
      .is("linked_booking_id", null).is("linked_booking_reference", null).order("id").range(from, to), maxCustomers);
    const converted = new Set<string>();
    for (let i = 0; i < candidates.length; i += batchSize) {
      for (const b of await pages((from, to) => client.from("bookings").select("id,corporate_request_id").in("corporate_request_id", candidates.slice(i, i + batchSize).map(r => text(r.id))).order("id").range(from, to))) converted.add(text(b.corporate_request_id));
    }
    for (const r of candidates) {
      const date = text(r.preferred_event_date), customerId = text(r.contact_customer_id);
      if (converted.has(text(r.id)) || (customerId && !customers.has(customerId)) || (selected && !selected.has(customerId))) continue;
      if (options.archived !== "all" && Boolean(r.archived_at) !== (options.archived === "archived")) continue;
      if ((options.from && date < options.from) || (options.to && (!date || date > options.to))) continue;
      if (options.search && !customerId && !normalized([r.company_name, r.contact_name, r.email, r.contact_number].join(" ")).includes(normalized(options.search))) continue;
      enquiries.push(r);
    }
  }
  const needsBooking = !globalContacts || options.from || options.to || !allContacts || options.kind !== "all";
  const grouped = new Map<string, Row[]>();
  for (const [id, b] of bookings) {
    if (!matchesBooking(b)) { bookings.delete(id); continue; }
    const key = text(b.customer_id), group = grouped.get(key) ?? []; group.push(b); grouped.set(key, group);
  }
  let eligible = [...customers.values()].filter(c => !needsBooking || grouped.has(text(c.id)) ||
    (allContacts && globalContacts && !options.from && !options.to && options.kind === "corporate" && corporateCustomerIds.has(text(c.id))));
  if (options.marketing) {
    // The audited CRM has preference labels only, no authoritative email-consent ledger.
    // Never turn a free-text preference, booking or cookie flag into verified consent.
    eligible = deduplicateMarketingCustomers(eligible.map(c => ({ ...c, id: text(c.id), email: text(c.email), verifiedConsent: false })));
  }
  if ((options.marketing && !eligible.length) || (!eligible.length && !enquiries.length)) throw new CustomerExportError(options.marketing
    ? "No customers have verified email-marketing consent evidence. Preference labels alone cannot be exported as a marketing list."
    : "No customers match these export filters.", 404);
  const payments = new Map<string, number>(), refunds = new Map<string, number>();
  const financial = options.columns.some(c => ["payments", "refunds", "netPayments", "unitemised"].includes(c));
  const filteredBookingIds = [...bookings.keys()];
  if (financial) for (let i = 0; i < filteredBookingIds.length; i += batchSize) {
    const batch = filteredBookingIds.slice(i, i + batchSize);
    const refundRows = await pages((from, to) => client.from("payment_refunds").select("id,booking_id,payment_id,refund_amount").in("booking_id", batch).eq("refund_status", "accepted").order("id").range(from, to));
    const refundedPayments = new Set(refundRows.map(r => text(r.payment_id)));
    for (const r of refundRows) refunds.set(text(r.booking_id), toMoney((refunds.get(text(r.booking_id)) ?? 0) + amount(r.refund_amount)));
    const paymentRows = await pages((from, to) => client.from("payments").select("id,booking_id,payment_status,amount").in("booking_id", batch).order("id").range(from, to));
    for (const p of paymentRows) if (successfulPaymentStatuses.has(text(p.payment_status)) || (p.payment_status === "refunded" && refundedPayments.has(text(p.id)))) {
      payments.set(text(p.booking_id), toMoney((payments.get(text(p.booking_id)) ?? 0) + amount(p.amount)));
    }
  }
  const companyNames = new Map<string, Set<string>>(), companies = new Map<string, string>(), companyAliases = new Map<string, Set<string>>();
  const requests = new Map<string, Row>(), requestReferences = new Map<string, Row>();
  if (options.columns.includes("company")) {
    const companyIds = new Set(eligible.map(c => text(c.company_id)).filter(Boolean));
    for (const b of bookings.values()) if (b.company_id) companyIds.add(text(b.company_id));
    for (const link of links) companyIds.add(text(link.company_id));
    for (const r of enquiries) if (r.company_id) companyIds.add(text(r.company_id));
    const list = [...companyIds];
    for (let i = 0; i < list.length; i += batchSize) for (const c of await pages((from, to) => client.from("companies").select("id,legal_name,trading_name").in("id", list.slice(i, i + batchSize)).order("id").range(from, to))) {
      const name = clean(c.trading_name) || clean(c.legal_name); companies.set(text(c.id), name);
      for (const alias of [c.trading_name, c.legal_name].filter(meaningfulCompany)) {
        const key = companyKey(alias), names = companyAliases.get(key) ?? new Set<string>(); names.add(name); companyAliases.set(key, names);
      }
    }
    for (const c of eligible) companyNames.set(text(c.id), new Set([companies.get(text(c.company_id)) ?? ""].filter(Boolean)));
    for (const link of links) { const name = companies.get(text(link.company_id)); if (name) companyNames.get(text(link.customer_id))?.add(name); }
    const requestIds = [...new Set([...bookings.values()].map(b => text(b.corporate_request_id)).filter(Boolean))];
    const references = [...new Set([...bookings.values()].map(b => text(b.booking_reference)).filter(Boolean))];
    for (const [field, values] of [["id", requestIds], ["linked_booking_reference", references]] as const) {
      for (let i = 0; i < values.length; i += batchSize) for (const r of await pages((from, to) => client.from("corporate_requests").select("id,linked_booking_reference,company_name,contact_name,contact_number,email").in(field, values.slice(i, i + batchSize)).order("id").range(from, to))) {
        requests.set(text(r.id), r); if (r.linked_booking_reference) requestReferences.set(text(r.linked_booking_reference), r);
      }
    }
  }
  const splitCompanies = options.kind === "corporate" && options.columns.includes("company");
  const entries: Entry[] = [];
  for (const c of eligible.sort((a, b) => text(a.id).localeCompare(text(b.id)))) {
    const customerBookings = grouped.get(text(c.id)) ?? [];
    const recordedCompanyNames = new Set(customerBookings.map(b => normalized(b.company_name)));
    const profileCompanies = [...(companyNames.get(text(c.id)) ?? [])].filter(meaningfulCompany);
    const groups = new Map<string, Entry>(), bookingCompanies = new Set<string>();
    for (const b of [...customerBookings].sort((a, b) => text(b.updated_at).localeCompare(text(a.updated_at)))) {
      const m = metadata(b), contact = m.customer as Row | undefined;
      const request = requests.get(text(b.corporate_request_id)) ?? requestReferences.get(text(b.booking_reference));
      const header = text(m.operationalNotes).match(/(?:^|\n)\s*Company\s*:\s*([^\r\n]+)/i)?.[1];
      let company = clean([companies.get(text(b.company_id)), b.company_name, request?.company_name, m.companyName, contact?.company, header,
        profileCompanies.length === 1 ? profileCompanies[0] : ""].find(meaningfulCompany));
      let name = clean(request?.contact_name) || clean(contact?.name) || clean([c.first_name, c.surname].filter(Boolean).join(" "));
      name = clean(name.replace(/\s+\d+(?:st|nd|rd|th)\s+visit\s*$/i, ""));
      for (const known of [company, ...profileCompanies]) {
        if (normalized(name).startsWith(`${normalized(known)} / `)) name = clean(name.slice(known.length + 3));
        else if (normalized(name).endsWith(` (${normalized(known)})`)) name = clean(name.slice(0, -known.length - 3));
      }
      const personParts = name.split(/\s+\/\s+/), companyParts = company.split(/\s+\/\s+/);
      if (companyParts.length === 2 && personParts.length === 2 &&
        ((normalized(personParts[0]) === normalized(companyParts[1]) && normalized(personParts[1]) === normalized(companyParts[0])) ||
          (companyKey(companyParts[1]).startsWith(companyKey(personParts[0])) && companyKey(companyParts[0]).startsWith(companyKey(personParts[1]))))) {
        company = companyParts[0]; name = companyParts[1];
      } else if (companyParts.length === 2 && normalized(companyParts[1]) === normalized(name)) company = companyParts[0];
      if (companyParts.length === 2 && personParts.length === 2 && normalized(companyParts[1]) === normalized(personParts[1]) &&
        recordedCompanyNames.has(normalized(companyParts[0]))) company = companyParts[0];
      if (companyParts.length === 2 && !name.includes("/") && companyKey(companyParts[1]).length >= 5 && companyKey(name).startsWith(companyKey(companyParts[1]))) company = companyParts[0];
      const aliases = companyAliases.get(companyKey(company)); if (aliases?.size === 1) company = [...aliases][0];
      if (meaningfulCompany(company)) bookingCompanies.add(company);
      const key = splitCompanies ? normalized(company) : "";
      const existing = groups.get(key);
      if (existing) { existing.bookings.push(b); continue; }
      groups.set(key, { customer: c, bookings: [b], company, name, email: clean(c.email) || clean(contact?.email) || clean(request?.email), mobile: clean(c.mobile) || clean(contact?.phone) || clean(request?.contact_number) });
    }
    if (splitCompanies && allContacts && globalContacts && !options.from && !options.to) for (const company of profileCompanies) {
      if (!groups.has(normalized(company))) groups.set(normalized(company), { customer: c, bookings: [], company, name: clean([c.first_name, c.surname].filter(Boolean).join(" ")), email: clean(c.email), mobile: clean(c.mobile) });
    }
    if (!groups.size) for (const company of splitCompanies && profileCompanies.length ? profileCompanies : [profileCompanies.join("; ")]) groups.set(company, { customer: c, bookings: [], company, name: clean([c.first_name, c.surname].filter(Boolean).join(" ")), email: clean(c.email), mobile: clean(c.mobile) });
    if (!splitCompanies) groups.values().next().value!.company = [...new Set([...profileCompanies, ...bookingCompanies])].sort().join("; ");
    entries.push(...groups.values());
  }
  for (const r of enquiries) {
    const c = customers.get(text(r.contact_customer_id)) ?? { id: `enquiry:${text(r.id)}`, created_at: r.created_at, preferences: { archivedAt: r.archived_at } };
    entries.push({ customer: c, bookings: [], company: companies.get(text(r.company_id)) || clean(r.company_name),
      name: clean(r.contact_name) || clean([c.first_name, c.surname].filter(Boolean).join(" ")),
      email: clean(r.email) || clean(c.email), mobile: clean(r.contact_number) || clean(c.mobile) });
  }
  const result = deduplicateContacts(entries);
  if (result.length > maxCustomers) throw new CustomerExportError("This export is too large. Narrow the filters and try again.", 413);
  if (splitCompanies) result.sort((a, b) => (a.company ? 0 : 1) - (b.company ? 0 : 1) || companyKey(a.company).localeCompare(companyKey(b.company)) || a.name.localeCompare(b.name));
  return result.map(entry => {
    const c = entry.customer, rows = entry.bookings, preferences = c.preferences as Row | null;
    const dates = rows.map(b => text(relation(b.shows)?.date)).sort();
    const sum = (field: string, activeOnly = false) => toMoney(rows.filter(b => !activeOnly || !["cancelled", "refunded"].includes(text(b.booking_status))).reduce((s, b) => s + amount(b[field]), 0));
    const paid = toMoney(rows.reduce((s, b) => s + (payments.get(text(b.id)) ?? 0), 0));
    const refunded = toMoney(rows.reduce((s, b) => s + (refunds.get(text(b.id)) ?? 0), 0));
    const values: Record<string, string | number | null> = {
      id: text(c.id), name: entry.name, email: entry.email, mobile: entry.mobile,
      company: entry.company, jobTitle: text(c.job_title), createdAt: text(c.created_at),
      vip: Array.isArray(preferences?.vipTags) ? preferences.vipTags.join("; ") : text(c.vip_status),
      notes: text(c.relationship_notes), dietary: text(c.dietary_requirements), marketing: text(preferences?.marketingPreference) || "Unknown", archived: preferences?.archivedAt ? "Yes" : "No",
      bookings: rows.length, guests: sum("guest_count", true), firstShow: dates[0] ?? "", lastShow: dates.at(-1) ?? "",
      venues: [...new Set(rows.map(b => text(relation(b.shows)?.venue)))].sort().join("; "), kinds: [...new Set(rows.map(kind))].sort().join("; "),
      value: sum("total_amount", true), recordedPaid: sum("amount_paid"), payments: paid, refunds: refunded, netPayments: toMoney(paid - refunded), outstanding: toMoney(rows.filter(b => !["cancelled", "refunded"].includes(text(b.booking_status))).reduce((s,b) => s + resolveBookingOutstandingBalance({ bookingOrigin: text(b.booking_origin), bookingSource: text(b.booking_source), bookingStatus: text(b.booking_status), paymentStatus: text(b.payment_status), totalAmount: amount(b.total_amount), confirmedPaidAmount: amount(b.amount_paid), recordedOutstanding: amount(b.balance_outstanding) }),0)),
      unitemised: toMoney(rows.reduce((s, b) => s + Math.max(0, amount(b.amount_paid) - (payments.get(text(b.id)) ?? 0)), 0)),
    };
    return Object.fromEntries(options.columns.map(key => [customerExportColumns[key], values[key]]));
  });
}
