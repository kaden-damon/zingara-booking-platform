import type { BookingAddon, DemoBooking, EntryLocationKey } from "./zingaraDemo";
import type { GuestReductionBasis } from "./guestReductionPolicy";
import type { OperationalFinancialComponents } from "./bookingOperationalAuthority";
import { operationalFinancialFields, validateOperationalFinancialComponents } from "./bookingOperationalAuthority";

const unavailableBookingAddonCatalogue: BookingAddon[] = [
  { id: "arrival-drinks", kind: "catalogue", name: "Arrival Drinks", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "branded-menu-cards", kind: "catalogue", name: "Branded Menu Cards", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "personalised-table-signage", kind: "catalogue", name: "Personalised Table Signage", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
];

export const bookingAddonCatalogue: BookingAddon[] = [
  { id: "face-painting-eye", kind: "catalogue", name: "Face Painting · Eye", price: 100, pricingType: "priced", quantity: 1, unitPrice: 100 },
  { id: "face-painting-half-face", kind: "catalogue", name: "Face Painting · Half Face", price: 200, pricingType: "priced", quantity: 1, unitPrice: 200 },
  { id: "face-painting-mask", kind: "catalogue", name: "Face Painting · Mask", price: 200, pricingType: "priced", quantity: 1, unitPrice: 200 },
  { id: "tarot-reading", kind: "catalogue", name: "Tarot Reading", price: 450, pricingType: "priced", quantity: 1, unitPrice: 450 },
  { id: "vip-bar", kind: "catalogue", name: "VIP Bar", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
];

export const corporateBarTabAddon: BookingAddon = {
  id: "corporate-bar-tab",
  kind: "catalogue",
  name: "Bar Tab",
  price: 0,
  pricingType: "operational",
  quantity: 1,
  unitPrice: 0,
};

const allBookingAddonCatalogue = [
  ...unavailableBookingAddonCatalogue,
  ...bookingAddonCatalogue,
];

const unavailableAddonNames = new Set([
  "arrival drinks",
  "branded menu cards",
  "branded menus",
  "personalised table signage",
  "personalized table signage",
]);

function normalizedAddonName(value: unknown) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-ZA");
}

const addonNameAliases: Record<string, string> = {
  "strictly halaal meal": "Strictly Halaal",
  "strictly halaal meals": "Strictly Halaal",
  "kosher meal": "Kosher",
  "kosher meals": "Kosher",
  "halaal meals": "Halaal Meal",
  "pre-paid bar tab": "Prepaid Bar Tab",
  "prepaid bar tab": "Prepaid Bar Tab",
  "face painting · eye · r100": "Face Painting · Eye",
  "face painting · half face · r200": "Face Painting · Half Face",
  "tarot reading · r450": "Tarot Reading",
};

export function getBookingAddonFilterName(value: unknown) {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  return addonNameAliases[normalizedAddonName(name)] ?? name;
}

export function bookingAddonIdentity(name: unknown) {
  return normalizedAddonName(getBookingAddonFilterName(name)).replace(/[\s\u2010-\u2015-]+/g, " ");
}

export function getBookingAddonSuggestions(name: string, catalogue: BookingAddon[], existing: BookingAddon[] = []) {
  const query = bookingAddonIdentity(name);
  if (!query) return [];
  const choices = new Map<string, BookingAddon>();
  for (const item of [...existing, ...catalogue]) {
    const key = bookingAddonIdentity(item.name);
    if (key.includes(query) && !choices.has(key)) choices.set(key, item);
  }
  const exact = choices.get(query);
  return exact ? [exact, ...[...choices.entries()].filter(([key]) => key !== query).map(([, item]) => item)] : [...choices.values()];
}

// Only explicit meal names qualify. Delivery and financial lines are not meals.
export function getBookingDietaryAddonId(addon: Pick<BookingAddon, "id" | "name">) {
  if (addon.id.startsWith("dietary-")) return addon.id;
  const name = normalizedAddonName(getBookingAddonFilterName(addon.name));
  return name === "strictly halaal" ? "dietary-strictly-halaal"
    : name === "kosher" ? "dietary-kosher" : null;
}

export function normalizeBookingAddonFilter(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 100 || value.some(
    (item) => typeof item !== "string" || !item.trim() || item.length > 200,
  )) throw new Error("Choose valid add-ons.");
  return [...new Set(value.map(normalizedAddonName))];
}

export function getBookingAddonFilterOptions(recorded: string[] = []) {
  const catalogue = getBookingAddonCatalogue(null, { includeCorporateBarTab: true });
  const names = new Map(catalogue.map((addon) => [normalizedAddonName(addon.name), addon.name]));
  for (const name of recorded) {
    const label = getBookingAddonFilterName(name);
    const key = normalizedAddonName(label);
    if (key && !names.has(key)) names.set(key, label);
  }
  return [...names].map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function expandBookingAddonFilter(value: unknown) {
  const selected = normalizeBookingAddonFilter(value).map(name => normalizedAddonName(getBookingAddonFilterName(name)));
  return [...new Set([...selected, ...Object.entries(addonNameAliases)
    .filter(([, name]) => selected.includes(normalizedAddonName(name))).map(([alias]) => alias), ...getBookingAddonCatalogue(null, { includeCorporateBarTab: true })
    .filter((addon) => selected.includes(normalizedAddonName(addon.name)))
    .map((addon) => addon.id.toLowerCase())])];
}

export function isUnavailableBookingAddonName(value: unknown) {
  const normalizedName = normalizedAddonName(value);
  return [...unavailableAddonNames].some(
    (name) => normalizedName === name || normalizedName.startsWith(`${name} ·`),
  );
}

export function validateNewCorporateAddonSelections(value: unknown) {
  if (!Array.isArray(value)) {
    throw new Error("Corporate add-ons must be supplied as a list.");
  }

  if (value.some(isUnavailableBookingAddonName)) {
    throw new Error("One or more selected add-ons are unavailable for new bookings.");
  }
}

export const restrictedDietaryAddonIds = [
  "dietary-strictly-halaal",
  "dietary-kosher",
] as const;

const johannesburgDietaryAddons: BookingAddon[] = [
  { id: "dietary-strictly-halaal", kind: "catalogue", name: "Strictly Halaal", price: 250, pricingType: "priced", quantity: 1, unitPrice: 250 },
  { id: "dietary-kosher", kind: "catalogue", name: "Kosher", price: 500, pricingType: "priced", quantity: 1, unitPrice: 500 },
];

export const operationalDietaryAddons: BookingAddon[] = [
  { id: "dietary-vegetarian", kind: "catalogue", name: "Vegetarian", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "dietary-vegan", kind: "catalogue", name: "Vegan", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "dietary-halaal-friendly", kind: "catalogue", name: "Halaal Friendly", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "dietary-gluten-free", kind: "catalogue", name: "Gluten Free", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "dietary-nut-allergy", kind: "catalogue", name: "Nut Allergy", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "dietary-dairy-free", kind: "catalogue", name: "Dairy Free", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
  { id: "dietary-other", kind: "catalogue", name: "Other Dietary Meal", price: 0, pricingType: "operational", quantity: 1, unitPrice: 0 },
];

export const internalDietaryAddons = [
  ...operationalDietaryAddons,
  ...johannesburgDietaryAddons,
];

const venueRestrictedAddonIds = new Set(
  johannesburgDietaryAddons.map((addon) => addon.id),
);

export function getBookingAddonCatalogue(
  location?: EntryLocationKey | null,
  options: { includeCorporateBarTab?: boolean } = {},
) {
  void location;
  return [
    ...bookingAddonCatalogue,
    ...internalDietaryAddons,
    ...(options.includeCorporateBarTab ? [corporateBarTabAddon] : []),
  ];
}

export function getPublicDietaryAddonCatalogue(
  location?: EntryLocationKey | null,
) {
  return location === "johannesburg" ? [...johannesburgDietaryAddons] : [];
}

export const serviceFeeGuestThreshold = 6;
export const serviceFeeRate = 0.125;

const maximumQuantity = 10_000;
const maximumUnitPrice = 10_000_000;

function currency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeQuantity(value: unknown) {
  const quantity = Number(value);

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maximumQuantity) {
    throw new Error("Each add-on quantity must be a whole number between 1 and 10,000.");
  }

  return quantity;
}

function normalizeUnitPrice(value: unknown) {
  const unitPrice = Number(value);

  if (
    !Number.isFinite(unitPrice) ||
    unitPrice < 0 ||
    unitPrice > maximumUnitPrice ||
    Math.abs(unitPrice * 100 - Math.round(unitPrice * 100)) > 1e-8
  ) {
    throw new Error("Each add-on unit price must be a valid non-negative Rand amount with no more than two decimals.");
  }

  return currency(unitPrice);
}

export function getBookingAddonTotal(addons: BookingAddon[] | null | undefined) {
  return currency(
    (addons ?? []).reduce((total, addon) => total + Number(addon.price || 0), 0),
  );
}

export function getBookingBarAddonTotal(addons: BookingAddon[]) {
  return getBookingAddonTotal(addons.filter(addon =>
    addon.id === corporateBarTabAddon.id || /^bar\s*tab\b/i.test(addon.name.trim())));
}

// Current component agreements supersede inferred catalogue/legacy allocations.
// A later cancellation allocation remains authoritative over an older agreement.
export function getOperationalFinancialProjection(
  metadata: Pick<Partial<DemoBooking>, "operationalFinancialAgreement" | "addons" | "valueAllocation" | "pricingProvenance"> | null | undefined,
  totalAmount: number,
) {
  const saved = metadata?.operationalFinancialAgreement;
  if (!saved || metadata?.valueAllocation) return null;
  const components = Object.fromEntries(
    [...operationalFinancialFields, "barGratuityAmount" as const].map(key => [key, saved[key]]),
  );
  if (!validateOperationalFinancialComponents(components, totalAmount)) return null;
  const barGratuityAmount = components.barGratuityAmount ?? 0;
  const addonsAmount = currency(components.barTabAmount + components.otherAmount - barGratuityAmount);
  const savedFee = metadata.pricingProvenance?.bookingFeeAmount;
  const bookingFeeAmount = savedFee != null && savedFee >= 0 &&
    currency(savedFee) === savedFee && savedFee <= components.otherAmount - barGratuityAmount ? savedFee : 0;
  const catalogueMatches = getBookingAddonTotal(metadata.addons) === currency(addonsAmount - bookingFeeAmount);
  const barTabAmount = components.barTabAmount > 0 ? components.barTabAmount
    : catalogueMatches ? getBookingBarAddonTotal(metadata.addons ?? []) : 0;
  return { components, ticketAmount: currency(components.ticketAmount - components.discountAmount),
    gratuityAmount: components.gratuityAmount, barGratuityAmount, addonsAmount,
    barTabAmount, otherAmount: currency(addonsAmount - barTabAmount), catalogueMatches, bookingFeeAmount,
    hasSeparateGratuity: components.barGratuityAmount !== undefined || barTabAmount === 0 };
}

export function normalizeInternalBookingAddons(
  value: unknown,
  options: {
    allowCorporateBarTab?: boolean;
    allowCorporateBarTabPricing?: boolean;
    allowCustomPricing: boolean;
    existingAddons?: BookingAddon[];
    location?: EntryLocationKey | null;
  },
): BookingAddon[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error("Booking add-ons must be supplied as a list.");

  const seenIds = new Set<string>();

  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object") throw new Error("An add-on item is invalid.");
    const item = raw as Record<string, unknown>;
    const requestedId = String(item.id ?? "").trim();
    const catalogueItem = [
      ...allBookingAddonCatalogue,
      ...internalDietaryAddons,
      corporateBarTabAddon,
    ].find(
      (candidate) => candidate.id === requestedId,
    );
    const quantity = normalizeQuantity(item.quantity ?? 1);

    if (catalogueItem) {
      const existingItem = options.existingAddons?.find(
        (candidate) => candidate.id === catalogueItem.id,
      );
      if (
        catalogueItem.id === corporateBarTabAddon.id &&
        !options.allowCorporateBarTab &&
        !existingItem
      ) {
        throw new Error("Bar Tab is available only for Corporate bookings and Full Show Buyouts.");
      }
      if (catalogueItem.id === corporateBarTabAddon.id && quantity !== 1) {
        throw new Error("Bar Tab accepts one total monetary amount.");
      }
      if (
        unavailableBookingAddonCatalogue.some(
          (candidate) => candidate.id === catalogueItem.id,
        ) &&
        !existingItem
      ) {
        throw new Error(`${catalogueItem.name} is unavailable for new bookings.`);
      }
      if (seenIds.has(catalogueItem.id)) throw new Error("The same catalogue add-on cannot be selected twice.");
      seenIds.add(catalogueItem.id);
      const catalogueUnitPrice = catalogueItem.unitPrice ?? catalogueItem.price;
      const requestedUnitPrice = normalizeUnitPrice(
        item.unitPrice ?? catalogueUnitPrice,
      );
      const existingUnitPrice = existingItem
        ? normalizeUnitPrice(
            existingItem.unitPrice ??
              Number(existingItem.price || 0) /
                (existingItem.quantity ?? 1),
          )
        : null;
      const preservesExistingOverride =
        existingUnitPrice !== null && requestedUnitPrice === existingUnitPrice;

      if (
        requestedUnitPrice !== catalogueUnitPrice &&
        !options.allowCustomPricing &&
        !(catalogueItem.id === corporateBarTabAddon.id && options.allowCorporateBarTabPricing) &&
        !preservesExistingOverride
      ) {
        throw new Error(
          "Booking-specific catalogue price changes require booking financial reconciliation access.",
        );
      }

      return {
        ...catalogueItem,
        name: existingItem?.name ?? catalogueItem.name,
        ...(item.description !== undefined || existingItem?.description !== undefined
          ? { description: String(item.description ?? existingItem?.description ?? "").trim() || undefined } : {}),
        catalogueUnitPrice,
        price: currency(requestedUnitPrice * quantity),
        quantity,
        unitPrice: requestedUnitPrice,
      };
    }

    if (venueRestrictedAddonIds.has(requestedId)) {
      throw new Error(
        "This priced dietary add-on is not configured for the booking venue.",
      );
    }

    const existingItem = options.existingAddons?.find(
      (candidate) => candidate.id === requestedId,
    );
    if (
      existingItem &&
      String(item.name ?? "") === existingItem.name &&
      String(item.description ?? "") === (existingItem.description ?? "") &&
      Number(item.price) === Number(existingItem.price) &&
      quantity === (existingItem.quantity ?? 1)
    ) {
      const existingUnitPrice =
        existingItem.unitPrice ?? Number(existingItem.price || 0) / quantity;
      return {
        ...existingItem,
        price: currency(existingUnitPrice * quantity),
        quantity,
        unitPrice: currency(existingUnitPrice),
      };
    }

    if (isUnavailableBookingAddonName(item.name)) {
      throw new Error("This add-on is unavailable for new bookings.");
    }

    if (!options.allowCustomPricing) {
      throw new Error("Custom-priced add-ons require booking financial reconciliation access.");
    }

    const name = String(item.name ?? "").trim();
    const description = String(item.description ?? "").trim();
    if (!name) throw new Error("Custom add-on item name is required.");
    if (name.length > 120) throw new Error("Custom add-on item name may not exceed 120 characters.");
    if (description.length > 500) throw new Error("Custom add-on notes may not exceed 500 characters.");
    if (!existingItem || bookingAddonIdentity(name) !== bookingAddonIdentity(existingItem.name)) {
      const equivalent = getBookingAddonCatalogue(options.location, { includeCorporateBarTab: true })
        .find(addon => bookingAddonIdentity(addon.name) === bookingAddonIdentity(name));
      if (equivalent) throw new Error(`Select ${equivalent.name} from the existing add-ons and set its quantity and agreed price.`);
      const duplicate = value.find((candidate, candidateIndex) => candidateIndex !== index &&
        bookingAddonIdentity((candidate as Record<string, unknown>)?.name) === bookingAddonIdentity(name));
      if (duplicate) throw new Error("This add-on already exists. Select it and update its quantity, price or notes.");
      if (value.slice(0, index).some(previous => {
        const prior = previous as Record<string, unknown>;
        return bookingAddonIdentity(prior.name) === bookingAddonIdentity(name) &&
          String(prior.description ?? "").trim() === description && Number(prior.unitPrice) === Number(item.unitPrice);
      })) throw new Error("This custom add-on is already listed. Update its quantity instead.");
    }
    const unitPrice = normalizeUnitPrice(item.unitPrice);
    const id = requestedId.startsWith("custom-")
      ? requestedId.slice(0, 100)
      : `custom-${index + 1}`;
    if (seenIds.has(id)) throw new Error("Each custom add-on must have a unique identifier.");
    seenIds.add(id);

    return {
      description: description || undefined,
      id,
      kind: "custom",
      name,
      price: currency(unitPrice * quantity),
      pricingType: unitPrice > 0 ? "priced" : "operational",
      quantity,
      unitPrice,
    };
  });
}

export function hasPricedBookingAddons(addons: BookingAddon[]) {
  return addons.some((addon) => Number(addon.price) > 0);
}

export function getDietaryAddonSummary(
  addons: BookingAddon[] | null | undefined,
) {
  return (addons ?? [])
    .filter((addon) => getBookingDietaryAddonId(addon) && Number(addon.quantity) > 0)
    .map((addon) => {
      const description = addon.description?.trim();
      return `${addon.name}: ${addon.quantity}${description ? ` (${description})` : ""}`;
    })
    .join(", ");
}

export function calculateBookingAddonFinancialUpdate(input: {
  amountPaid: number;
  currentServiceFee: number;
  currentTotalAmount: number;
  newAddonsTotal: number;
  oldAddonsTotal: number;
  partySize: number;
  subtotalAmount: number;
}) {
  const subtotalAmount = Math.max(Number(input.subtotalAmount) || 0, 0);
  const addonDelta = currency(
    Math.max(input.newAddonsTotal, 0) - Math.max(input.oldAddonsTotal, 0),
  );
  const nextSubtotal = currency(
    Math.max(subtotalAmount + addonDelta, 0),
  );
  const serviceFeeDelta =
    input.currentServiceFee > 0 && input.partySize >= serviceFeeGuestThreshold
      ? currency(addonDelta * serviceFeeRate)
      : 0;
  const serviceFee = currency(
    Math.max(Number(input.currentServiceFee) || 0, 0) + serviceFeeDelta,
  );
  const totalAmount = currency(
    Math.max(Number(input.currentTotalAmount) || 0, 0) +
      addonDelta +
      serviceFeeDelta,
  );
  const amountPaid = Math.max(Number(input.amountPaid) || 0, 0);

  return {
    amountPaid,
    balanceOutstanding: currency(Math.max(totalAmount - amountPaid, 0)),
    createsCredit: amountPaid > totalAmount,
    serviceFee,
    subtotalAmount: nextSubtotal,
    totalAmount,
  };
}

// Reuse known components and reserve released paid money; never issue a refund.
export function getOperationalAddonAgreement(input: {
  basis: GuestReductionBasis; addonDelta: number; gratuityDelta: number;
  barTabDelta?: number;
  complimentary: boolean; amountPaid: number; discountAmount: number;
}): OperationalFinancialComponents | null {
  const { basis } = input;
  const knownAggregate = basis.blockedReason === "Mixed seating prices require authorised Accounts review." &&
    currency(basis.ticketAmount + basis.gratuityAmount + basis.barTabAmount + basis.otherAmount) === currency(basis.totalAmount);
  if (basis.blockedReason && !basis.contractComponentsKnown && !knownAggregate && !input.complimentary) return null;
  const free = input.complimentary;
  const barDelta = !free && basis.barTabAmount > 0 ? input.barTabDelta ?? 0 : 0;
  const components: OperationalFinancialComponents = {
    ticketAmount: (free ? 0 : basis.ticketAmount) + input.discountAmount,
    gratuityAmount: currency((free ? 0 : basis.gratuityAmount) + input.gratuityDelta),
    barTabAmount: currency((free ? 0 : basis.barTabAmount) + barDelta),
    otherAmount: currency((free ? 0 : basis.otherAmount) + input.addonDelta - barDelta),
    discountAmount: input.discountAmount,
    forfeitedAmount: basis.retainedAmounts?.forfeitedAmount ?? 0,
    gratuityForfeitedAmount: basis.retainedAmounts?.gratuityForfeitedAmount ?? 0,
    refundReviewAmount: basis.retainedAmounts?.refundReviewAmount ?? 0,
    gratuityReviewAmount: basis.retainedAmounts?.gratuityReviewAmount ?? 0,
    ...(basis.barGratuityAmount !== undefined ? { barGratuityAmount: basis.barGratuityAmount } : {}),
  };
  if (Object.values(components).some(value => !Number.isFinite(value) || value < 0) ||
    (components.barGratuityAmount ?? 0) > components.otherAmount) return null;
  const retained = operationalFinancialFields.reduce((sum, key) => sum + (key === "discountAmount" ? -components[key] : components[key]), 0);
  const allocatedPaid = Math.min(input.amountPaid, basis.totalAmount);
  components.refundReviewAmount = currency(components.refundReviewAmount + Math.max(allocatedPaid - retained, 0));
  return components;
}
