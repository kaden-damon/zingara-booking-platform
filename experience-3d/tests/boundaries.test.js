import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createBoundaries } from '../src/boundaries.js'
import { architecture as a, zones } from '../src/model.js'

test('The stroke surface covers both arcs, both end caps and all four sides of each balcony', () => {
  const scene = new T.Scene()
  createBoundaries(scene)
  scene.updateMatrixWorld()
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0))
  for (const { id, level } of zones) {
    const surface = scene.children.find((m) => m.visible && m.position.y === level + 0.4)
    const { extent, centre, edge, runway } = surface.material.uniforms
    function check(x, y) {
      ray.ray.origin.set(x, 200, y)
      assert.ok(ray.intersectObject(surface).length, id + ' stroke gap at ' + [x, y])
    }
    const band = a.bands.find((item) => item.id === id)
    if (band) {
      assert.equal(extent.value.x - extent.value.y, band.inner)
      assert.equal(extent.value.x + extent.value.y, band.outer)
      assert.equal(runway.value, a.runwayHalfHeight)
      const end = T.MathUtils.degToRad(a.angle)
      assert.deepEqual(edge.value.toArray(), [Math.sin(end), -Math.cos(end)])
      for (const sign of [-1, 1]) {
        for (const r of [band.inner, band.outer]) {
          for (let i = 0; i <= 64; i++) {
            const t = end + ((Math.PI - 2 * end) * i) / 64
            check(a.cx + Math.cos(t) * r, a.cy + sign * Math.sin(t) * r)
          }
        }
        for (let r = band.inner; r <= band.outer; r += 5) {
          const x = Math.cos(end) * r
          const y = Math.sin(end) * r
          check(a.cx + x, a.cy + sign * y)
          check(a.cx - x, a.cy + sign * Math.max(y, a.runwayHalfHeight))
        }
      }
    } else {
      const { innerLeft, right, top, bottom, inset } = a.balcony
      const { x, y } = centre.value
      assert.equal(a.cx + x - extent.value.x, innerLeft)
      assert.equal(a.cx + x + extent.value.x, right - inset)
      assert.equal(a.cy - y - extent.value.y, top + inset)
      assert.equal(a.cy - y + extent.value.y, bottom - inset)
      for (const sign of [-1, 1])
        for (const dx of [-1, 0, 1])
          for (const dy of [-1, 0, 1])
            check(a.cx + x + dx * extent.value.x, a.cy + sign * y + dy * extent.value.y)
    }
  }
})

test('Only overhead fills occlusions, and emphasis updates shared uniforms without new geometry', () => {
  const scene = new T.Scene()
  const update = createBoundaries(scene)
  assert.equal(scene.children.length, 2 * zones.length)
  for (const { id, color, level } of zones) {
    const pair = scene.children.filter((m) => m.position.y === level + 0.4)
    const face = pair.find((m) => m.material.depthFunc === T.LessEqualDepth)
    const behind = pair.find((m) => m.material.depthFunc === T.GreaterDepth)
    assert.equal(face.geometry, behind.geometry)
    assert.ok(
      pair.every((m) => m.material.depthTest && !m.material.depthWrite && m.material.forceSinglePass),
    )
    const { focus, tint } = face.material.uniforms
    assert.equal(tint, behind.material.uniforms.tint)
    const base = new T.Color(color).convertLinearToSRGB()
    update(id, 1, 1)
    assert.ok(face.visible && behind.visible)
    assert.equal(focus.value, 1)
    assert.ok(tint.value.equals(base))
    update(id, 0.5, 0.25)
    assert.equal(behind.material.uniforms.fade.value, 0.25)
    assert.equal(focus.value, 0.5)
    update(id, -1, 0)
    assert.ok(face.visible && !behind.visible)
    assert.equal(focus.value, 0)
    assert.ok(Math.max(...tint.value.toArray()) <= 0.18)
    update(id, 0, 0)
    assert.ok(tint.value.equals(base))
  }
  assert.equal(scene.children.filter((m) => m.visible).length, zones.length)
})
