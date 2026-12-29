import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Raycaster, Vector3 } from 'three'
import { balcony, furniture } from '../src/seating.js'
import { zones, views, perspective, architecture as a, tables } from '../src/model.js'
import { preset, adjust, between } from '../src/camera.js'

for (const frame of [
  { w: 1024, h: 720, height: 900 },
  { w: 750, h: 710, height: 1024 },
  { w: 382, h: 477, height: 844 },
]) {
  test('Camera anchors, direction, transition endpoints and zoom bounds at width ' + frame.w, () => {
    const start = preset(null, null, frame)
    assert.ok(start.y > a.radius)
    for (const zone of zones) {
      const { table, chair } = perspective(zone)
      assert.equal(table.zone, zone.id)
      const guest = preset(zone, 'guest', frame)
      assert.deepEqual([guest.x, guest.z], [chair.x, chair.y])
      assert.equal(guest.y, zone.level + (zone.id === 'royal-balcony' ? 32.5 : 26))
      assert.equal(guest.yaw, Math.atan2(chair.x - a.cx, chair.y - a.cy))
      const turned = adjust(guest, 2, 0, 0.1)
      assert.deepEqual([turned.x, turned.y, turned.z], [guest.x, guest.y, guest.z])
      assert.equal(turned.fov, 28)
      let prev = start
      for (const view of views) {
        const pose = preset(zone, view, frame)
        for (let i = 0; i <= 20; i++) {
          const step = between(prev, pose, i / 20)
          assert.ok(Object.values(step).every(Number.isFinite))
          assert.ok(step.y > zone.level)
          if (i === 20) for (const key in pose) assert.ok(Math.abs(step[key] - pose[key]) < 1e-6)
        }
        prev = pose
      }
    }
  })
}

test('Climb from the balcony keeps the stage within the desktop frame', () => {
  const frame = { w: 914, h: 656, height: 800 }
  const start = preset(
    zones.find((zone) => zone.id === 'royal-balcony'),
    'guest',
    frame,
  )
  const end = preset(null, null, frame)
  for (let i = 0; i <= 60; i++) {
    const { x, y, z, pitch, yaw, fov } = between(start, end, i / 60)
    const dx = a.cx - x,
      dy = 14 - y,
      dz = a.cy - z
    const along = dx * Math.sin(yaw) + dz * Math.cos(yaw)
    const right = dx * Math.cos(yaw) - dz * Math.sin(yaw)
    const up = dy * Math.cos(pitch) - along * Math.sin(pitch)
    const depth = -dy * Math.sin(pitch) - along * Math.cos(pitch)
    const scale = frame.height / (2 * depth * Math.tan((fov * Math.PI) / 360))
    assert.ok(depth > 0 && Math.abs(right * scale) < frame.w / 2 && Math.abs(up * scale) < frame.h / 2)
  }
})

test('The open side and both full radial partitions fit the Private Booths Table shot', () => {
  const zone = zones.find((z) => z.id === 'royal-booths')
  const { table } = perspective(zone)
  const { inner, outer } = a.bands.find((b) => b.id === zone.id)
  const index = tables.indexOf(table)
  const edges = [table, tables[index + 1]].map((t) => ((t.rotation - 96) * Math.PI) / 180)
  for (const frame of [
    { w: 1022, h: 738, height: 900 },
    { w: 804, h: 784, height: 1180 },
    { w: 385, h: 485, height: 852 },
    { w: 314, h: 247, height: 568 },
    { w: 576, h: 285, height: 390 },
  ]) {
    const { x, y, z, pitch, yaw, fov } = preset(zone, 'table', frame)
    assert.ok(Math.hypot(x - a.cx, z - a.cy) < inner)
    const focal = frame.height / (2 * Math.tan((fov * Math.PI) / 360))
    for (const angle of edges)
      for (const r of [inner, outer])
        for (const height of [0, 27]) {
          const dx = a.cx + r * Math.cos(angle) - x,
            dz = a.cy + r * Math.sin(angle) - z
          const dy = zone.level + height - y
          const along = dx * Math.sin(yaw) + dz * Math.cos(yaw)
          const right = dx * Math.cos(yaw) - dz * Math.sin(yaw)
          const up = dy * Math.cos(pitch) - along * Math.sin(pitch)
          const depth = -dy * Math.sin(pitch) - along * Math.cos(pitch)
          assert.ok(depth > 0)
          assert.ok((Math.abs(right) * focal) / depth < frame.w / 2 - 6)
          assert.ok((Math.abs(up) * focal) / depth < frame.h / 2 - 6)
        }
  }
})

test('All four guest sightlines clear the seating, partitions and balcony rails', () => {
  const parts = []
  const add = (id, geometry, tint, x, y, z, w, h, d, yaw) => {
    const piece = new Mesh(geometry)
    piece.position.set(x, y, z)
    piece.rotation.y = yaw
    piece.scale.set(w, h, d)
    piece.updateMatrixWorld()
    parts.push(piece)
  }
  furniture(add)
  balcony(add)
  for (const zone of zones) {
    const { x, y, z } = preset(zone, 'guest', { w: 1022, h: 738, height: 900 })
    const eye = new Vector3(x, y, z)
    for (const height of [13.6, 17]) {
      const delta = new Vector3(a.cx, height, a.cy).sub(eye)
      const ray = new Raycaster(eye, delta.clone().normalize(), 0, delta.length())
      assert.equal(ray.intersectObjects(parts, false).length, 0, zone.id)
    }
  }
})

test('Exploration fits the tent and enlarges the overview across both orientations', () => {
  const points = Array.from({ length: 64 }, (_, i) => {
    const angle = i * Math.PI / 32
    return [a.cx + a.radius * Math.cos(angle), a.cy + a.radius * Math.sin(angle)]
  })
  for (const z of [a.balcony.top, a.lowerBottom]) {
    points.push([a.balcony.right, z], [a.roofJoin, z])
  }
  for (const [height, listW, listH, w, h] of [
    [900, 1022, 738, 1354, 746],
    [1180, 804, 784, 771, 1014],
    [852, 385, 485, 369, 686],
    [390, 576, 285, 793, 280],
    [320, 314, 234, 534, 210],
  ]) {
    const list = preset(null, 'zone', { height, w: listW, h: listH })
    const explore = preset(null, 'explore', { height, w, h })
    const { x, y, z, pitch, yaw, fov } = explore
    const focal = height / (2 * Math.tan(fov * Math.PI / 360))
    assert.equal(yaw === Math.PI / 2, w < h)
    assert.ok(explore.distance < list.distance)
    for (const [px, pz] of points) {
      const dx = px - x, dz = pz - z
      const along = dx * Math.sin(yaw) + dz * Math.cos(yaw)
      const right = dx * Math.cos(yaw) - dz * Math.sin(yaw)
      for (const edge of [-30, 118]) {
        const up = (edge - y) * Math.cos(pitch) - along * Math.sin(pitch)
        const depth = -(edge - y) * Math.sin(pitch) - along * Math.cos(pitch)
        assert.ok(depth > 0)
        assert.ok(Math.abs(right) * focal / depth <= w / 2 + 0.001)
        assert.ok(Math.abs(up) * focal / depth <= h / 2 + 0.001)
      }
    }
    assert.deepEqual(between(explore, list, 1), list)
  }
})
