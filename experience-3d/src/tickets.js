// Zone-only display data. Prices follow the legacy local demonstration copy.
// Ticket counts are invented examples, independent of Floor Studio or inventory.
const examples = new Map([
  ['golden-circle', { price: 1470, available: 16 }],
  ['middle-ring', { price: 1260, available: 24 }],
  ['royal-booths', { price: 1420, available: 8 }],
  ['royal-balcony', { price: 1340, available: 12 }],
])

/** A host can supply its own zoneId -> display offer adapter at this boundary.
 * @returns {{price:number, currency:string, available:number, demo:boolean}|undefined}
 */
export function previewOffer(zoneId) {
  const example = examples.get(zoneId)
  if (example) return { ...example, currency: 'ZAR', demo: true }
}

export function priceLabel({ price, currency }) {
  return new Intl.NumberFormat('en-ZA', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(price)
}

export const tickets = {
  label: 'Demo pricing & availability',
  offer(id) {
    const offer = previewOffer(id)
    return { price: priceLabel(offer), availability: offer.available, allowed: true }
  },
}
