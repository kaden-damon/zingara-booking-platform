import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Matrix3, Matrix4, Vector3 } from 'three'
import { OBB } from 'three/addons/math/OBB.js'
import { balcony, furniture } from '../src/seating.js'

// Measure the rendered instances in their own axes. A chair can tuck under
// a table, so test the cushion/legs and the curved back as separate volumes.
function bounds(
  { geo, w, h, d, yaw, x, y, z },
  box = new Box3().setFromBufferAttribute(geo.attributes.position),
) {
  const scale = new Vector3(w, h, d)
  const rotation = new Matrix3().setFromMatrix4(new Matrix4().makeRotationY(yaw))
  const center = box.getCenter(new Vector3()).multiply(scale).applyMatrix3(rotation)
  const half = box.getSize(new Vector3()).multiply(scale).multiplyScalar(0.5)
  return new OBB(center.add(new Vector3(x, y, z)), half, rotation)
}

test('Furniture clears other pieces, the partition trim and the balcony perimeter', () => {
  const objects = []
  const envelopes = new Map()
  let table = 0
  const collect = (id, geo, tint, x, y, z, w, h, d, yaw, finish) => {
    if (finish === 'floor') return
    if (geo.userData.tabletop && finish === 'brass') table++
    const chair = geo.type === 'BufferGeometry' && !geo.userData.tabletop
    const kind = chair ? 'chair' : geo.type === 'BoxGeometry' ? 'screen' : 'table'
    const part = { geo, x, y, z, w, h, d, yaw }
    if (kind === 'chair') {
      if (!envelopes.has(geo)) {
        const lower = new Box3(),
          back = new Box3()
        const triangle = [new Vector3(), new Vector3(), new Vector3()]
        for (let i = 0; i < geo.index.count; i += 3) {
          triangle.forEach((p, j) => p.fromBufferAttribute(geo.attributes.position, geo.index.getX(i + j)))
          const volume = triangle.some((p) => p.y > 10) ? back : lower
          for (const p of triangle) volume.expandByPoint(p)
        }
        envelopes.set(geo, [lower, back])
      }
      // Sweep the occupied volume a short distance behind each chair.
      // The booth backs have less space against the fixed velvet partitions.
      const travel = id === 'royal-booths' ? 2 : id === 'royal-balcony' ? 10 : 4
      for (const volume of envelopes.get(geo)) {
        const box = bounds(part, volume)
        box.halfSize.z += travel / 2
        box.center.add(new Vector3(0, 0, travel / 2).applyMatrix3(box.rotation))
        objects.push({ kind, x, z, box })
      }
    } else objects.push({ kind, table, x, z, box: bounds(part) })
  }
  furniture(collect)
  balcony((id, geo, tint, x, y, z, w, h, d, yaw, finish) => {
    if (geo.type === 'LatheGeometry' || finish === true)
      objects.push({ kind: 'rail', x, z, box: bounds({ geo, x, y, z, w, h, d, yaw }) })
  })
  assert.equal(objects.filter((o) => o.kind === 'chair').length, 411 * 4)
  const label = (p) => p.kind + ' at ' + [p.x, p.z].map(Math.round)
  for (const [i, a] of objects.entries()) {
    for (let j = i + 1; j < objects.length; j++) {
      const b = objects[j]
      if (a.kind === 'table' && b.kind === 'table' && a.table === b.table) continue
      if (a.kind === 'chair' && b.kind === 'chair' && a.x === b.x && a.z === b.z) continue
      if (a.kind === b.kind && (a.kind === 'rail' || a.kind === 'screen')) continue
      if (
        a.box.center.distanceToSquared(b.box.center) >
        (a.box.halfSize.length() + b.box.halfSize.length()) ** 2
      )
        continue
      if (a.box.intersectsOBB(b.box)) assert.fail(label(a) + ' intersects ' + label(b))
    }
  }
})
