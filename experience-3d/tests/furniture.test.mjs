import test from 'node:test'
import assert from 'node:assert/strict'
import { architecture as a, getZone, tables3D, zones, tableHeight, proportions } from '../src/model.js'
import { furniture, balcony } from '../src/seating.js'
import { disc, rad } from '../src/mesh.js'
import { previewOffer } from '../src/tickets.js'

const parts = []
furniture((id, geo, tint, x, y, z, w, h, d, yaw, finish) => {
  parts.push({ id, geo, x, y, z, w, h, d, yaw, finish })
})

test('All 74 larger tops use the 3D centres, orientations and single candles', () => {
  const tops = parts.filter((p) => p.geo.userData.tabletop && p.finish === 'brass')
  const lamps = parts.filter((p) => p.finish === true && p.geo === disc)
  assert.equal(tops.length, 74)
  assert.equal(lamps.length, 74)
  for (const [i, t] of tables3D.entries()) {
    const level = getZone(t.zone).level
    const top = tops[i],
      lamp = lamps[i]
    assert.deepEqual(
      [top.id, top.x, top.y, top.z, top.yaw],
      [t.zone, t.x, level + tableHeight - 0.6, t.y, -t.rotation * rad],
    )
    assert.deepEqual([lamp.id, lamp.x, lamp.y, lamp.z], [t.zone, t.x, level + tableHeight + 3, t.y])
    const { w, h } = proportions(t)
    assert.ok(w > t.w && h > t.h)
    top.geo.computeBoundingBox()
    const { min, max } = top.geo.boundingBox
    for (const [actual, expected] of [
      [(max.x - min.x) * top.w, w],
      [(max.z - min.z) * top.d, h],
    ])
      assert.ok(Math.abs(actual - expected) < 0.01, t.number + ' footprint ' + actual + ' vs ' + expected)
  }
})

test('Every upholstered chair is on its socket and shares the same cached frame and fabric', () => {
  const expected = tables3D.flatMap((t) => t.chairs.map((p) => [t.zone, p.x, getZone(t.zone).level, p.y]))
  assert.equal(expected.length, 411)
  for (const finish of ['velvet', 'brass']) {
    const chairs = parts.filter(
      (p) => p.finish === finish && p.geo.type === 'BufferGeometry' && !p.geo.userData.tabletop,
    )
    assert.equal(new Set(chairs.map((p) => p.geo)).size, 1)
    assert.deepEqual(
      chairs.map((p) => [p.id, p.x, p.y, p.z]),
      expected,
    )
  }
})

test('All chair feet and pedestal rims have a level surface at their points of contact', () => {
  const support = parts.find((p) => p.finish === 'floor')
  assert.equal(support.y + support.h / 2, getZone(support.id).level)
  assert.equal(support.y - support.h / 2, -1)
  const offset = (x, z, yaw) => [x * Math.cos(yaw) + z * Math.sin(yaw), z * Math.cos(yaw) - x * Math.sin(yaw)]
  function supported(id, x, z) {
    const band = a.bands.find((b) => b.id === id)
    if (!band) {
      const b = a.balcony
      return (
        x > b.innerLeft + b.inset &&
        x < b.right - 2 * b.inset &&
        Math.abs(z - a.cy) > a.cy - b.bottom + 2 * b.inset &&
        Math.abs(z - a.cy) < a.cy - b.top - 2 * b.inset
      )
    }
    const r = Math.hypot(x - a.cx, z - a.cy)
    if (r >= band.inner && r <= band.outer && Math.abs(z - a.cy) >= r * Math.sin(a.angle * rad)) return true
    const [dx, dz] = offset(x - support.x, z - support.z, -support.yaw)
    return id === support.id && Math.abs(dx) <= support.w / 2 && Math.abs(dz) <= support.d / 2
  }
  let legs = 0,
    bases = 0
  for (const p of parts.filter((p) => p.geo.userData.contacts)) {
    assert.equal(p.y, getZone(p.id).level)
    for (const [x, z, r] of p.geo.userData.contacts) {
      if (r < 1) legs++
      else bases++
      for (let i = 0; i < 16; i++) {
        const t = (i * Math.PI) / 8
        const travel = p.id === 'royal-booths' ? 2 : p.id === 'royal-balcony' ? 10 : 4
        for (const shift of r < 1 ? [0, travel] : [0]) {
          const [dx, dz] = offset((x + r * Math.cos(t)) * p.w, (z + r * Math.sin(t)) * p.d + shift, p.yaw)
          assert.ok(supported(p.id, p.x + dx, p.z + dz), p.id + ' unsupported at ' + [p.x + dx, p.z + dz])
        }
      }
    }
  }
  assert.deepEqual([legs, bases], [411 * 4, 138])
})

test('Sample tickets are disposable, zone-only values', () => {
  assert.equal(previewOffer('205'), undefined)
  assert.equal(previewOffer('middle-ring/guest'), undefined)
  assert.deepEqual(
    zones.map((z) => previewOffer(z.id).price),
    [1470, 1260, 1420, 1340],
  )
  for (const { id } of zones) {
    const offer = previewOffer(id)
    assert.ok(offer.demo && offer.currency === 'ZAR' && offer.available > 0)
    offer.available = 0
    assert.ok(previewOffer(id).available > 0)
  }
})

test('Both balcony wings have a single low rail on deck-mounted posts', () => {
  const rails = [],
    posts = []
  const anchors = new Set()
  const level = getZone('royal-balcony').level
  balcony((id, geo, tint, x, y, z, w, h) => {
    if (geo === disc && w === 6) assert.equal(y - h / 2, -1)
    if (geo.type !== 'LatheGeometry') return
    if (w > 1) rails.push(y - level)
    else {
      geo.computeBoundingBox()
      assert.equal(y, level - 0.6)
      anchors.add([x, z].join('/'))
      posts.push(y + geo.boundingBox.max.y * h - level)
    }
  })
  assert.deepEqual(rails, Array(8).fill(7))
  assert.deepEqual(posts, Array(120).fill(7))
  assert.equal(anchors.size, 120)
})
