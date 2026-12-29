import { chairParts, pedestal, rearTrim, screen, tabletop, turned } from './furniture.js'
import { architecture as a, tables3D, getZone, proportions, tableHeight } from './model.js'
import { box, disc, orb, paths, rad, rounded, slab } from './mesh.js'

const gold = '#c49851'
const ebony = '#332631'
const tones = {
  'golden-circle': ['#46311a', '#c28b25', '#72391f'],
  'middle-ring': ['#063823', '#10935e', '#00563f'],
  'royal-booths': ['#450c1a', '#a0142a', '#94132b'],
  'royal-balcony': ['#58321a', '#d8710f', '#763318'],
}

export function seating({ put }) {
  for (const { id, upper, lower } of a.bands) {
    const { level } = getZone(id)
    const halves = [...paths(upper), ...paths(lower)]
    put(id, slab(halves, level + 2), tones[id][0], 0, level, 0, 1, 1, 1, 0, 'floor')
  }
  balcony(put)
  furniture(put)
}

export function furniture(put) {
  const tops = new Map()
  const { upholstery, frame } = chairParts()
  const foot = pedestal()
  const column = turned(
    [
      [1, -0.5],
      [1, 0.5],
    ],
    48,
  )
  // Low brass votive with a recessed shoulder and a fine top rim.
  const holder = turned(
    [
      [0, 0],
      [2.12, 0],
      [2.15, 0.25],
      [1.86, 0.44],
      [1.65, 1.13],
      [1.8, 1.37],
      [1.75, 1.51],
      [1.25, 1.51],
      [1.25, 0],
    ],
    16,
  )
  for (const t of tables3D) {
    const { zone: id, type, x, y: z } = t
    const { w, h, chair } = proportions(t)
    const { level } = getZone(id)
    const surface = level + tableHeight
    const [, linen, fabric] = tones[id]
    const yaw = -t.rotation * rad
    // Reuse the original five top shapes, including the shorter overhang at 400.
    const key = [type, t.w, t.h].join('/')
    if (!tops.has(key)) tops.set(key, tabletop(type, t.w, t.h))
    const top = tops.get(key)
    put(id, top, gold, x, surface - 0.6, z, w / t.w, 1.6, h / t.h, yaw, 'brass')
    put(id, top, linen, x, surface, z, (w - 1.6) / t.w, 0.76, (h - 1.6) / t.h, yaw, 'linen')
    // The aisle-side support under 400 meets the ring at its existing
    // radial cut. Clip the box there so the two level top faces don't fight.
    if (
      id === 'middle-ring' &&
      t.chairs.some((p) => Math.abs(p.y - a.cy) < Math.abs(p.x - a.cx) * Math.tan(a.angle * rad))
    ) {
      const dx = Math.sin(yaw),
        dz = Math.cos(yaw)
      const inner = (x - a.cx) * dx + (z - a.cy) * dz
      const outer = t.h / 2 + 17
      const shift = (outer + inner) / 2
      put(
        id,
        box,
        tones[id][0],
        x - dx * shift,
        (level - 1) / 2,
        z - dz * shift,
        t.w + 4,
        level + 1,
        outer - inner,
        yaw,
        'floor',
      )
    }
    // Limit the unsupported overhang on the long balcony tops.
    const spread = id === 'royal-balcony' ? w / 2 - 16 : w * 0.31
    const stem = tableHeight - 1.8
    const base = w / t.w
    for (const offset of type === 'round' ? [0] : [-spread, spread]) {
      const px = x + offset * Math.cos(yaw),
        pz = z - offset * Math.sin(yaw)
      put(id, column, ebony, px, level + stem / 2, pz, 2.5 * base, stem, 2.5 * base, 0, 'wood')
      put(id, foot, gold, px, level, pz, base, 1, base, 0, 'brass')
    }
    // A single low table light gives a scale cue at seated height.
    put(id, holder, gold, x, surface, z, 1, 1, 1, 0, 'brass')
    put(id, disc, '#fff2c4', x, surface + 3, z, 1.35, 3.5, 1.35, 0, true)

    for (const p of t.chairs) {
      const angle = p.yaw ?? (
        type === 'round'
          ? Math.atan2(p.x - x, p.y - z)
          : yaw + ((p.x - x) * Math.sin(yaw) + (p.y - z) * Math.cos(yaw) < 0 ? Math.PI : 0)
      )
      put(id, upholstery, fabric, p.x, level, p.y, ...chair, angle, 'velvet')
      put(id, frame, gold, p.x, level, p.y, ...chair, angle, 'brass')
    }
  }
  booths(put)
}

function booths(put) {
  const { id, level } = getZone('royal-booths')
  const { inner, outer } = a.bands.find((b) => b.id === id)
  const panel = screen()
  const cap = rearTrim()
  const r = (inner + outer) / 2
  function partition(x, z, width, depth, angle, trim = box) {
    put(id, panel, tones[id][2], x, level + 13, z, width, 26, depth, angle, 'velvet')
    put(id, trim, gold, x, level + 26.2, z, width, 1, depth + 0.45, angle, 'brass')
    put(id, trim, gold, x, level + 1.2, z, width, 2.4, depth + 0.25, angle, 'brass')
  }
  function divider(phi) {
    partition(a.cx + r * Math.cos(phi), a.cy + r * Math.sin(phi), outer - inner, 3.6, -phi)
  }

  // Studio gives each booth its first divider. Share the next divider
  // within each half and mirror the first at the far end of the run.
  for (const half of [1, -1]) {
    const row = tables3D.filter((t) => t.type === 'booth' && (t.y - a.cy) * half > 0)
    const edges = row.map((t) => (t.rotation - 96) * rad)
    edges.push(half * Math.PI - edges[0])
    for (const phi of edges) divider(phi)
    for (const [i, t] of row.entries()) {
      // Keep the rear on its original line, 37 units behind the table.
      // Intersect in table axes, accounting for the drawing's rounded centres
      // and unequal pitches. Bury each end just inside the fluted divider.
      const theta = t.rotation * rad
      const c = Math.cos(theta),
        s = Math.sin(theta)
      const x = t.x + 37 * s,
        z = t.y - 37 * c
      const along = (x - a.cx) * c + (z - a.cy) * s
      const across = (z - a.cy) * c - (x - a.cx) * s
      const edge = (phi) => across / Math.tan(phi - theta) - along
      const left = edge(edges[i]) + 0.65
      const right = edge(edges[i + 1]) - 0.65
      const offset = (left + right) / 2
      partition(x + c * offset, z + s * offset, right - left, 6, -theta, cap)
    }
  }
}

export function balcony(put) {
  const { id, level } = getZone('royal-balcony')
  const { innerLeft: left, right, top, bottom, inset } = a.balcony
  const w = right - inset - left,
    h = bottom - top - 2 * inset,
    x = left + w / 2
  const deck = rounded(w, h, 6, 12)
  const inlay = rounded(w - 18, h - 18, 5, 1)
  const railHeight = 7
  const deckDrop = 0.6
  const spindle = turned(
    [
      [0.9, 0],
      [0.9, 1],
      [0.47, 1.65],
      [0.41, 12.25],
      [0.78, 12.8],
      [0.78, 14],
    ],
    8,
  )
  const rail = turned(
    [
      [1, -0.5],
      [1, 0.5],
    ],
    10,
  ).rotateZ(Math.PI / 2)
  for (const start of [top, a.lowerTop]) {
    const z = start + inset + h / 2
    put(id, deck, tones[id][0], x, level - deckDrop, z, 1, 1, 1, 0, 'wood')
    put(id, inlay, gold, x, level - 0.3, z, 1, 1, 1, 0, 'brass')
    put(id, inlay, tones[id][0], x, level, z, 0.982, 1, 0.982, 0, 'floor')
    for (const dx of [-1, 1])
      for (const dz of [-1, 1]) {
        const px = x + dx * (w / 2 - 14),
          pz = z + dz * (h / 2 - 14)
        // Keep the column head in the slab and meet the salon floor at -1.
        put(id, disc, ebony, px, (level - 10) / 2, pz, 6, level - 8, 6, 0, 'wood')
        put(id, disc, gold, px, level - 15, pz, 7.4, 5, 7.4, 0, 'brass')
      }
    // Keep the post feet on the rounded deck. Walk the four sides in
    // order so each corner receives one spindle and one rounded finial.
    const edgeX = w / 2 - 2.5,
      edgeZ = h / 2 - 2.5
    const corners = [
      [x - edgeX, z - edgeZ],
      [x + edgeX, z - edgeZ],
      [x + edgeX, z + edgeZ],
      [x - edgeX, z + edgeZ],
    ]
    for (const [i, [x0, z0]] of corners.entries()) {
      const [x1, z1] = corners[(i + 1) % corners.length]
      const length = Math.hypot(x1 - x0, z1 - z0)
      const yaw = Math.atan2(z0 - z1, x1 - x0)
      put(id, rail, gold, (x0 + x1) / 2, level + railHeight, (z0 + z1) / 2, length, 0.68, 0.68, yaw, 'brass')
      for (let j = 0; j < 15; j++) {
        const px = x0 + ((x1 - x0) * j) / 15,
          pz = z0 + ((z1 - z0) * j) / 15
        put(id, spindle, gold, px, level - deckDrop, pz, 1, (railHeight + deckDrop) / 14, 1, 0, 'brass')
        if (j % 5 === 0) put(id, orb, '#ffdc8b', px, level + railHeight + 1, pz, 1.7, 1.7, 1.7, 0, true)
      }
    }
  }
}
