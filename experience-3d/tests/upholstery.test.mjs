import assert from 'node:assert/strict'
import test from 'node:test'
import { Mesh, Raycaster, Vector3 } from 'three'
import { chairParts } from '../src/furniture.js'
import { architecture as a, getZone, tables } from '../src/model.js'
import { furniture } from '../src/seating.js'
import { rad } from '../src/mesh.js'

test('Both runs of booths are closed on three sides through the velvet and both trims', () => {
  const { id, level } = getZone('royal-booths')
  const booths = tables.filter((t) => t.type === 'booth')
  const { inner, outer } = a.bands.find((b) => b.id === id)
  const layers = [
    { height: 1.2, thickness: 2.4, depth: 3.85, members: [] },
    { height: 13, thickness: 26, depth: 3.6, members: [] },
    { height: 26.2, thickness: 1, depth: 4.05, members: [] },
  ]
  furniture((zone, geometry, tint, x, y, z, w, h, d, yaw) => {
    if (zone !== id || geometry.type !== 'BoxGeometry') return
    const layer = layers.find((l) => l.height + level === y)
    assert.equal(h, layer.thickness)
    const mesh = new Mesh(geometry)
    mesh.rotation.y = yaw
    mesh.scale.set(w, h, d)
    mesh.position.set(x, y, z)
    mesh.updateMatrixWorld()
    layer.members.push(mesh)
  })

  assert.equal(booths.length, 23)
  const ray = new Raycaster()
  for (const { height, depth, members } of layers) {
    const sides = members.filter((m) => m.scale.x === outer - inner)
    const backs = members.filter((m) => m.scale.x !== outer - inner)
    assert.equal(new Set(sides.map((m) => m.rotation.y)).size, 25)
    assert.equal(sides.length, 25)
    assert.equal(backs.length, booths.length)
    for (const t of booths) {
      const angle = t.rotation * rad
      const centre = new Vector3(t.x, level + height, t.y)
      const back = backs.find((m) => m.rotation.y === -angle)
      assert.ok(Math.abs(back.worldToLocal(centre.clone()).z * back.scale.z - 37) < 1e-5)
      assert.ok(sides.some((m) => m.rotation.y === -(t.rotation - 96) * rad))
      // Even at the narrowest flute, both corners of each end face must
      // sit inside the same divider. This catches gaps between sampled rays.
      for (const end of [-0.5, 0.5]) {
        const corners = [-0.5, 0.5].map((z) => back.localToWorld(new Vector3(end, 0, z)))
        const hits = sides.filter((m) =>
          corners.every((corner) => {
            const p = m.worldToLocal(corner.clone())
            return Math.abs(p.x) < 0.5 && Math.abs(p.z) < 0.77 / 2
          }),
        )
        assert.equal(hits.length, 1, t.number + ' unjoined end at ' + height)
        assert.ok(Math.abs(hits[0].scale.z - depth) < 1e-5)
      }
      // Test the actual triangles, stopping short of neighbouring booths.
      ray.far = outer - inner
      for (let degrees = -90; degrees <= 90; degrees++) {
        const phi = angle - Math.PI / 2 + degrees * rad
        ray.set(centre, new Vector3(Math.cos(phi), 0, Math.sin(phi)))
        assert.ok(ray.intersectObjects(members, false).length, t.number + ' gap at ' + degrees)
      }
      for (const offset of [-40, 0, 40]) {
        const start = centre.clone().addScaledVector(new Vector3(Math.cos(angle), 0, Math.sin(angle)), offset)
        ray.set(start, new Vector3(-Math.sin(angle), 0, Math.cos(angle)))
        assert.equal(ray.intersectObjects(members, false).length, 0, t.number + ' blocked front')
      }
    }
  }
})

test('Rounded shared chair surfaces have welded seams, unit normals and the approved envelope', () => {
  const { upholstery, frame } = chairParts()
  for (const [part, width, crown] of [[upholstery, 8.06, 18.046], [frame, 8.1, 17.5472]]) {
    part.computeBoundingBox()
    const { min, max } = part.boundingBox
    assert.ok(Math.abs(max.x - min.x - width) < 1e-4)
    assert.ok(Math.abs(max.y - crown) < 1e-4)
    const { position, normal } = part.attributes
    const points = new Set()
    for (let i = 0; i < position.count; i++) {
      const n = new Vector3().fromBufferAttribute(normal, i)
      assert.ok(Math.abs(n.length() - 1) < 1e-5)
      points.add(new Vector3().fromBufferAttribute(position, i).toArray().join('/'))
    }
    assert.equal(points.size, position.count)
    for (let i = 0; i < part.index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, part.index.getX(i + k)))
      assert.ok(b.sub(a).cross(c.sub(a)).lengthSq() > 1e-12)
    }
  }
  const { position, normal } = upholstery.attributes
  const rim = []
  const crest = new Set()
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i)
    if (Math.abs(p.y - 8.25) < 1e-5) rim.push(new Vector3().fromBufferAttribute(normal, i))
    if (p.y > 13) crest.add(p.x.toFixed(2))
  }
  assert.ok(crest.size > 100)
  assert.ok(rim.length >= 40)
  rim.sort((a, b) => Math.atan2(a.x, a.z) - Math.atan2(b.x, b.z))
  for (const [i, n] of rim.entries()) assert.ok(n.dot(rim[(i + 1) % rim.length]) > 0.98)
})
