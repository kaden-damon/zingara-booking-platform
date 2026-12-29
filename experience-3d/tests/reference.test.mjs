import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import floor from '../src/floor.json' with { type: 'json' }

const { architecture: a, tables, zones } = floor
const table = (number) => tables.find((t) => t.number === number)

test('original guest SVG and complete Floor Studio export match the reviewed references', async () => {
  const hash = (data) => createHash('sha256').update(data).digest('hex')
  const svg = await readFile(new URL('../../public/brand/final_venue_floorplan.svg', import.meta.url))
  assert.equal(hash(svg), '313aaa381460d42451d97fb1e90d15606a3e2ac2b36270795411165895c5f305')
  // Check every path, table, angle and socket even when the editor checkout is absent.
  assert.equal(
    hash(JSON.stringify(floor)),
    '5321fb2056940ddf8bb6493899f4cf8b189094951abe34082b7a27244de87fcc',
  )
})

test('four zones retain their original drawings and omit operational fields', () => {
  assert.deepEqual(
    zones.map(({ id, name }) => {
      const units = tables.filter((t) => t.zone === id)
      return [id, name, units.length, units.flatMap((t) => t.chairs).length]
    }),
    [
      ['golden-circle', 'Golden Circle', 23, 116],
      ['middle-ring', 'Middle Ring', 24, 125],
      ['royal-booths', 'Private Booths', 23, 138],
      ['royal-balcony', 'Royal Balcony', 4, 32],
    ],
  )
  assert.equal(tables.length, 74)
  assert.equal(new Set(tables.map((t) => t.number)).size, 74)
  assert.equal(tables.flatMap((t) => t.chairs).length, 411)
  for (const zone of zones) assert.deepEqual(Object.keys(zone), ['id', 'name'])
  for (const t of tables) {
    assert.deepEqual(Object.keys(t), ['number', 'type', 'zone', 'x', 'y', 'w', 'h', 'rotation', 'chairs'])
    for (const chair of t.chairs) assert.deepEqual(Object.keys(chair), ['x', 'y'])
  }
})

test('stage, runway, rings and mirrored balcony wings share the editor coordinates', () => {
  assert.deepEqual([a.cx, a.cy, a.radius, a.angle], [700, 640, 590, 14])
  assert.deepEqual(
    a.bands.map((b) => [b.inner, b.outer]),
    [
      [105, 335],
      [355, 455],
      [475, 585],
    ],
  )
  assert.deepEqual([a.stageRadius, a.runwayHalfHeight], [76, 46])
  const onArc = (x, dy, radius) => assert.ok(Math.abs(Math.hypot(x - a.cx, dy) - radius) < 1e-6)
  onArc(a.stageJoin, a.runwayHalfHeight, a.stageRadius)
  onArc(a.runwayJoin, a.runwayHalfHeight, a.radius - 6)
  onArc(a.roofJoin, a.balcony.top - a.cy, a.radius)
  onArc(a.entryJoin, a.balcony.bottom - a.cy, a.radius)
  assert.equal(a.lowerTop + a.balcony.bottom, a.cy * 2)
  assert.equal(a.lowerBottom + a.balcony.top, a.cy * 2)
})

test('reference-only numbering, orientations and rotated chair locations survive projection', () => {
  assert.equal(table('400').zone, 'middle-ring')
  assert.equal(table('406').zone, 'golden-circle')
  assert.equal(table('501').rotation, 226.66666666666666)
  assert.equal(table('501').type, 'banquet')
  assert.equal(table('606').chairs.length, 2)
  assert.deepEqual(table('602').chairs, [
    { x: 700, y: 782 },
    { x: 700, y: 830 },
  ])
  assert.deepEqual(table('6').chairs[1], { x: 706.8, y: 1196 })
  assert.deepEqual(table('205').chairs[4], { x: 714.217960907612, y: 1021.0725902277301 })
  assert.deepEqual(table('800').chairs[0], { x: 1331.3333333333333, y: 877 })
})
