import * as T from 'three'
import { createSurfaces } from './surfaces.js'
import { halos } from './lights.js'
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js'

// Floor Studio paths lie in X/Z. Extrude down from the visible top surface.
const loader = new SVGLoader()
export function paths(d) {
  return loader
    .parse('<svg xmlns="http://www.w3.org/2000/svg"><path d="' + d + '"/></svg>')
    .paths[0].toShapes(true)
}
export function slab(shapes, depth) {
  return new T.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 64 }).rotateX(
    Math.PI / 2,
  )
}
export function rounded(w, h, r, depth) {
  const x = -w / 2,
    y = -h / 2,
    a = w / 2,
    b = h / 2
  const s = new T.Shape()
  s.moveTo(x + r, y)
    .lineTo(a - r, y)
    .quadraticCurveTo(a, y, a, y + r)
    .lineTo(a, b - r)
    .quadraticCurveTo(a, b, a - r, b)
    .lineTo(x + r, b)
    .quadraticCurveTo(x, b, x, b - r)
    .lineTo(x, y + r)
    .quadraticCurveTo(x, y, x + r, y)
  return new T.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 4 }).rotateX(Math.PI / 2)
}

export const box = new T.BoxGeometry()
export const disc = new T.CylinderGeometry(1, 1, 1, 16)
export const orb = new T.SphereGeometry(1, 8, 6)
export const rad = Math.PI / 180

// One batch per primitive and finish. Per-instance colours keep wood,
// brass, fabric and the luminous trim distinct without a draw per object.
export function batches(scene, compact) {
  const groups = new Map()
  const lamps = new Map()
  const surfaces = createSurfaces(compact)
  const cursor = new T.Object3D()
  const color = new T.Color()
  const targets = []
  const point = new T.Vector3()
  function put(zone, geometry, tint, x, y, z, w = 1, h = 1, d = 1, yaw = 0, finishType = false) {
    if (finishType === true && (geometry === orb || geometry === disc)) {
      if (!lamps.has(zone)) lamps.set(zone, [])
      lamps.get(zone).push(x, y + h * 0.5, z)
    }
    const key = [geometry.id, finishType].join('/')
    if (!groups.has(key)) groups.set(key, { geometry, finishType, parts: [] })
    cursor.position.set(x, y, z)
    cursor.rotation.set(0, yaw, 0)
    cursor.scale.set(w, h, d)
    cursor.updateMatrix()
    // Stamp the actual transformed feet once, into the existing floor map.
    for (const [dx, dz, radius] of geometry.userData.contacts ?? []) {
      point.set(dx, 0, dz).applyMatrix4(cursor.matrix)
      surfaces.contact(point.x, point.z, radius * Math.sqrt(w * d))
    }
    groups.get(key).parts.push({ matrix: cursor.matrix.clone(), tint, zone })
  }
  function line(zone, tint, x1, z1, x2, z2, y, height, width, finishType = false) {
    put(
      zone,
      box,
      tint,
      (x1 + x2) / 2,
      y,
      (z1 + z2) / 2,
      Math.hypot(x2 - x1, z2 - z1) + 0.15,
      height,
      width,
      Math.atan2(z1 - z2, x2 - x1),
      finishType,
    )
  }
  function finish() {
    for (const { geometry, finishType, parts } of groups.values()) {
      // Share the vertex buffers between finishes, but keep zone indices
      // local to this batch. Only five uniforms change during a hover.
      const shape = new T.BufferGeometry().setIndex(geometry.index)
      shape.attributes = { ...geometry.attributes }
      const indices = new Uint8Array(parts.length)
      shape.setAttribute('zoneIndex', new T.InstancedBufferAttribute(indices, 1))
      const mesh = new T.InstancedMesh(
        shape,
        surfaces.material(finishType, !!geometry.userData.contacts),
        parts.length,
      )
      parts.forEach(({ matrix, tint, zone }, i) => {
        indices[i] = surfaces.index.get(zone)
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, color.set(tint))
      })
      mesh.castShadow = mesh.receiveShadow = finishType !== true
      // Ray-test only the main surfaces, never chair legs, candles or trim.
      // Unzoned floor and runway slabs stop hits through the stage.
      if (geometry.type === 'ExtrudeGeometry' || geometry.userData.tabletop) {
        mesh.userData.zones = parts.map((p) => p.zone)
        targets.push(mesh)
      }
      scene.add(mesh)
    }
    const fades = new Map()
    for (const [zone, points] of lamps) {
      const glow = halos(points, zone)
      fades.set(zone, glow.material.uniforms.fade)
      scene.add(glow)
    }
    function adjust(zone, value) {
      surfaces.adjust(zone, value)
      if (fades.has(zone)) fades.get(zone).value = 1 + value * (value < 0 ? 0.98 : 0.45)
    }
    groups.clear()
    return { targets, adjust, dispose: surfaces.dispose }
  }
  return { put, line, finish }
}
