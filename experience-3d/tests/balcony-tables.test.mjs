import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Mesh, Raycaster, Vector3 } from 'three'
import { architecture as a, getZone, proportions, tables, tables3D } from '../src/model.js'
import { furniture, balcony } from '../src/seating.js'

const id = 'royal-balcony'
const settings = tables3D.filter((t) => t.zone === id)
const pieces = []
function collect(zone, geometry, tint, x, y, z, w, h, d, angle, finish) {
  const mesh = new Mesh(geometry)
  mesh.position.set(x, y, z)
  mesh.rotation.y = angle
  mesh.scale.set(w, h, d)
  mesh.updateMatrixWorld()
  pieces.push({ zone, mesh, finish })
}
furniture(collect)
balcony(collect)

test('Only the 3D balcony uses mirrored settings with evenly spaced side and end chairs', () => {
  assert.equal(settings.length, 4)
  assert.equal(tables3D.length, 74)
  for (const [i, t] of tables3D.entries()) {
    const original = tables[i]
    if (t.zone !== id) {
      assert.equal(t, original)
      continue
    }
    assert.equal(t.number, original.number)
    assert.equal(t.rotation, original.rotation)
    assert.equal(t.chairs.length, original.chairs.length)
    assert.equal(original.chairs.filter((p) => p.y < original.y).length, 5)
    const wing = Math.sign(t.y - a.cy)
    const row = t.chairs.filter((c) => c.yaw === undefined)
    const end = t.chairs.filter((c) => c.yaw === -Math.PI / 2)
    assert.equal(row.length, 6)
    assert.equal(end.length, 2)
    for (const [j, c] of row.entries()) {
      assert.equal(c.y, t.y - wing * (proportions(t).h / 2 + 4))
      if (j) assert.equal(c.x - row[j - 1].x, 26)
    }
    assert.equal(end[0].x, end[1].x)
    assert.equal(end[1].y - end[0].y, 28)
    assert.equal((end[1].y + end[0].y) / 2, t.y)
    const opposite = settings.find((s) => Math.abs(s.y + t.y - 2 * a.cy) < 1e-5)
    for (const c of t.chairs) {
      assert.ok(opposite.chairs.some((p) => p.x === c.x && Math.abs(p.y + c.y - 2 * a.cy) < 1e-5))
    }
  }
})

test('Measured outside clearances match on both decks and leave just over twice that space in the centre aisle', () => {
  const lamps = pieces.filter(
    (p) => p.zone === id && p.finish === true && p.mesh.geometry.type === 'SphereGeometry',
  )
  const { innerLeft, right, inset, top, bottom } = a.balcony
  const deckWidth = right - inset - innerLeft
  const centre = innerLeft + deckWidth / 2
  const deckDepth = bottom - top - 2 * inset
  // Use the largest projecting finial, even between the posts.
  const edge = Math.min(...lamps.map(({ mesh }) => mesh.position.x + mesh.scale.x)) - innerLeft
  assert.ok(Math.abs(edge - 4.2) < 1e-5)
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05, String(actual))
  for (const start of [top, a.lowerTop]) {
    const middle = start + inset + deckDepth / 2
    const pair = settings.filter((t) => Math.abs(t.y - middle) < deckDepth / 2)
    assert.equal(pair.length, 2)
    for (const pull of [0, 4, 10]) {
      const ranges = pair.map((t) => {
        const bounds = new Box3()
        for (const { mesh, zone } of pieces) {
          if (zone !== id) continue
          const { x, z } = mesh.position
          if (mesh.geometry.userData.tabletop && x === t.x && z === t.y) {
            bounds.expandByObject(mesh, true)
          } else if (t.chairs.some((p) => p.x === x && p.y === z)) {
            const shift = new Vector3(0, 0, pull).applyQuaternion(mesh.quaternion)
            bounds.union(new Box3().setFromObject(mesh, true).translate(shift))
          }
        }
        close(bounds.min.x - innerLeft - edge, 25 - pull)
        close(right - inset - edge - bounds.max.x, 25)
        if (!pull) close(bounds.getCenter(new Vector3()).x, centre)
        return bounds
      }).sort((l, r) => l.min.z - r.min.z)
      const outside = [
        ranges[0].min.z - (start + inset + edge),
        start + inset + deckDepth - edge - ranges[1].max.z,
      ].sort((l, r) => l - r)
      close(outside[0], 25 - pull)
      close(outside[1], 25)
      close(ranges[1].min.z - ranges[0].max.z, 54 - pull)
    }
  }
})

test('All 32 balcony chairs clear the centre and each Guest anchor sees across the stage', () => {
  const meshes = pieces.map((p) => p.mesh)
  const ray = new Raycaster()
  for (const t of settings) {
    for (const [index, chair] of t.chairs.entries()) {
      const eye = new Vector3(chair.x, getZone(id).level + getZone(id).eyeHeight, chair.y)
      for (const height of [13.6, 17, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70]) {
        for (const offset of index === 0 ? [-0.8, 0, 0.8] : [0]) {
          const delta = new Vector3(a.cx, height, a.cy + offset * a.stageRadius).sub(eye)
          ray.far = delta.length()
          ray.set(eye, delta.normalize())
          assert.equal(ray.intersectObjects(meshes, false).length, 0, t.number)
        }
      }
    }
  }
})

test('Shared rolled edges are closed, smoothly shaded and consistently wound', () => {
  const tops = new Set(pieces.map((p) => p.mesh.geometry).filter((g) => g.userData.tabletop))
  assert.equal(tops.size, 5)
  for (const geometry of tops) {
    const { position, normal } = geometry.attributes
    const edges = new Map()
    const vector = (attr, i) => new Vector3().fromBufferAttribute(attr, i)
    for (let i = 0; i < geometry.index.count; i += 3) {
      const indices = [0, 1, 2].map((j) => geometry.index.getX(i + j))
      const [a, b, c] = indices.map((j) => vector(position, j))
      const face = b.sub(a).cross(c.sub(a)).normalize()
      for (const [k, j] of indices.entries()) {
        const next = indices[(k + 1) % 3]
        const n = vector(normal, j)
        assert.ok(Math.abs(n.length() - 1) < 1e-5)
        assert.ok(face.dot(n) > 0.95)
        assert.ok(n.dot(vector(normal, next)) > 0.90)
        const key = Math.min(j, next) + '/' + Math.max(j, next)
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
    }
    for (const count of edges.values()) assert.equal(count, 2)
  }
  const feet = pieces.filter(({ mesh }) => mesh.geometry.userData.contacts?.length === 1)
  assert.equal(feet.length, 138)
  assert.equal(new Set(feet.map((p) => p.mesh.geometry)).size, 1)
  const { parameters, attributes } = feet[0].mesh.geometry
  assert.ok(parameters.segments >= 64)
  const stride = parameters.points.length
  for (let i = 0; i < attributes.normal.count - stride; i++) {
    const n = new Vector3().fromBufferAttribute(attributes.normal, i)
    const next = new Vector3().fromBufferAttribute(attributes.normal, i + stride)
    assert.ok(Math.abs(n.length() - 1) < 1e-5 && n.dot(next) > 0.99)
  }
})
