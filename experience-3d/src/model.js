import drawing from './floor.json' with { type: 'json' }

export const { architecture, tables } = drawing

// Heights are illustrative Floor Studio units. Chairs are camera anchors,
// never UI targets. The SVG fallback always uses the source tables above.
const presentation = {
  'golden-circle': {
    color: '#FFD437',
    level: 0,
    anchor: ['602', 1],
    subtitle: 'Closest to the stage',
    description: 'Round and long tables bring you close to the stage and runway.',
  },
  'middle-ring': {
    color: '#00FF66',
    level: 14,
    anchor: ['205', 4],
    subtitle: 'Raised, panoramic views',
    description: 'Raised tables just beyond the Golden Circle give you a wide view of the stage.',
  },
  'royal-booths': {
    color: '#FF0000',
    level: 27,
    anchor: ['6', 1],
    subtitle: 'Private, outer ring',
    description: 'Velvet partitions frame your own table along the outer curve of the tent.',
  },
  'royal-balcony': {
    color: '#FF9500',
    level: 80,
    // Seated eye in the larger balcony setting, measured from the deck.
    eyeHeight: 32.5,
    anchor: ['800', 0],
    subtitle: 'Above the salon',
    description: 'Tables on two elevated wings overlook the salon and the full length of the runway.',
  },
}
export const zones = drawing.zones.map((zone) => ({ ...zone, ...presentation[zone.id] }))
export const getZone = (id) => zones.find((zone) => zone.id === id)
export const views = ['zone', 'table', 'guest']
export function perspective(zone) {
  const [number, index] = zone.anchor
  const table = tables3D.find((t) => t.number === number && t.zone === zone.id)
  return { table, chair: table.chairs[index] }
}

// Fit the two settings to the clear deck inside the largest rail finials.
// One illustrative aisle is about a chair width. The two inside aisles meet.
const { innerLeft, right, top, bottom, inset } = architecture.balcony
const railInset = 2.5 + 1.7
const aisle = 25
// Leave four additional units in the shared aisle for views between settings.
const halfAisle = aisle + 2
const deckWidth = right - inset - innerLeft
const deckDepth = bottom - top - 2 * inset
const settingDepth = (deckDepth - railInset * 2) / 2
// The velvet back and piping project 10.64 units beyond the chair centre.
// Centre the entire furnished footprint, including the chairs at one end.
const tuck = 4
const chairOverhang = tuck + 10.64
const balconySize = {
  w: deckWidth - 2 * (railInset + aisle) - chairOverhang,
  h: settingDepth - aisle - halfAisle - chairOverhang,
  chair: [2.6, 1.2, 2.05],
}

// The original 5+3 sockets stay in the drawing. Mirror the 3D settings
// across the runway. The inner long side and stage end keep the view open
// above the table when a seated guest turns towards the stage.
export const tables3D = tables.map((t) => {
  if (t.zone !== 'royal-balcony') return t
  const wing = Math.sign(t.y - architecture.cy)
  const start = wing < 0 ? top : architecture.lowerTop
  const middle = start + inset + deckDepth / 2
  const centreX = innerLeft + deckWidth / 2
  const centreY = middle + Math.sign(t.y - middle) * ((settingDepth + halfAisle - aisle) / 2)
  const x = centreX + chairOverhang / 2
  const y = centreY + wing * (chairOverhang / 2)
  const row = t.chairs.length - 2
  const chairs = t.chairs.map((_, i) => {
    if (i < row) {
      return {
        x: centreX + (i - (row - 1) / 2) * 26,
        y: y - wing * (balconySize.h / 2 + tuck),
      }
    }
    return {
      x: x - balconySize.w / 2 - tuck,
      y: y + (i === row ? -14 : 14),
      yaw: -Math.PI / 2,
    }
  })
  return { ...t, x, y, chairs }
})

export const tableHeight = 16.5
export function proportions(t) {
  if (t.zone === 'royal-balcony') return balconySize
  if (t.type === 'round') return { w: 39, h: 39, chair: [1.62, 1.08, 1.5] }
  if (t.type === 'banquet') return { w: 88, h: 46, chair: [1.26, 1.08, 1.37] }
  // Leave pull-back space against the rear upholstery and on the narrow aisle ledge.
  if (t.type === 'booth') return { w: 80, h: 42, chair: [1.51, 1.08, 1.08] }
  if (t.number === '400') return { w: 65, h: 40, chair: [1.03, 1.08, 1.26] }
  return { w: 70, h: 40, chair: [1.4, 1.08, 1.36] }
}
