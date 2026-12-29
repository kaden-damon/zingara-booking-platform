import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

// Profile points are [radius, height] in the same units as the drawing.
export function turned(points, segments, start, sweep) {
  return new T.LatheGeometry(
    points.map(([r, y]) => new T.Vector2(r, y)),
    segments,
    start,
    sweep,
  )
}

// Bend a padded profile around the seat. Keep the original wing tips and
// recline, rounding the last part of each wing through a quarter ellipse.
function wrap(profile) {
  const arcSteps = 30
  const capSteps = 5
  const steps = arcSteps + capSteps * 2
  const tipRadius = Math.hypot(3.9, 1.12)
  const tipAngle = Math.atan2(3.9, 1.12)
  const capAngle = 0.635 / tipRadius
  const geometry = turned(profile, steps)
  const { position } = geometry.attributes
  for (let column = 0; column <= steps; column++) {
    const side = column - steps / 2
    const arc = Math.min(1, Math.abs(side) / (arcSteps / 2))
    const cap = (Math.max(0, Math.abs(side) - arcSteps / 2) * Math.PI) / (2 * capSteps)
    const angle = Math.sign(side) * (arc * (tipAngle - capAngle) + capAngle * Math.sin(cap))
    const wing = (angle / tipAngle) ** 4
    const thickness = Math.cos(cap) * (1 - 0.55 * wing)
    for (const [row, [radius, height]] of profile.entries()) {
      const r = tipRadius + (radius - tipRadius) * thickness
      const crown = Math.max(0, height - 15.92)
      const y = (height - 7.2 - crown * (1 - thickness)) * 1.16 * (1 - 0.46 * wing)
      position.setXYZ(
        column * profile.length + row,
        r * Math.sin(angle),
        7.2 + y,
        r * Math.cos(angle) + y * 0.06,
      )
    }
  }
  return geometry
}

// World-space fabric and brass need no UV seams. Weld the pole of the
// cushion, the wing tips and the closed profile before averaging normals.
function smoothParts(parts) {
  const shell = mergeGeometries(parts)
  shell.deleteAttribute('uv')
  shell.deleteAttribute('normal')
  const joined = mergeVertices(shell)
  const indices = joined.index.array
  let end = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    if (a === b || b === c || a === c) continue
    indices[end++] = a
    indices[end++] = b
    indices[end++] = c
  }
  joined.setIndex(new T.BufferAttribute(indices.slice(0, end), 1))
  joined.computeVertexNormals()
  return joined
}

// Merge once per finish. All 411 chairs share two instance batches.
export function chairParts() {
  const cushion = turned(
    [
      [3.55, 7.05],
      [4.03, 7.58],
      [4.03, 8.25],
      [3.96, 8.62],
      [3.76, 8.93],
      [3.4, 9.07],
      [2.1, 9.23],
      [0, 9.3],
    ],
    48,
  )
  const crest = Array.from({ length: 7 }, (_, i) => {
    const angle = (Math.PI * i) / 6
    return [3.865 + 0.635 * Math.cos(angle), 15.92 + 0.63 * Math.sin(angle)]
  })
  const upholstery = smoothParts([
    cushion,
    wrap([
      [3.5, 7.2],
      [4.3, 7.2],
      ...crest,
      [3.5, 7.2],
    ]),
  ])
  const frame = [
    turned(
      [
        [0, 6.56],
        [3.67, 6.56],
        [4.05, 7.58],
      ],
      48,
    ),
    wrap([
      [4.46, 15.55],
      [4.59, 15.84],
      [4.38, 16.12],
    ]),
  ]
  const contacts = []
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const leg = new T.CylinderGeometry(0.38, 0.21, 6.8, 5, 1, true)
      const tiltX = -z * 0.085,
        tiltZ = x * 0.085
      const centre = new T.Vector3(x * 2.38, 3.35, z * 2.38)
      frame.push(leg.rotateX(tiltX).rotateZ(tiltZ).translate(centre.x, centre.y, centre.z))
      const tip = new T.Vector3(0, -leg.parameters.height / 2, 0)
        .applyEuler(new T.Euler(tiltX, 0, tiltZ, 'ZYX'))
        .add(centre)
      contacts.push([tip.x, tip.z, leg.parameters.radiusBottom])
    }
  }
  const brass = smoothParts(frame)
  brass.userData.contacts = contacts
  return { upholstery, frame: brass }
}

// Sweep the same rolled edge around circular and straight-sided tops.
// Each ring has analytic normals. A flat face meets the roll tangentially,
// without averaging long cap triangles into the curved metal highlights.
export function tabletop(type, width, depth) {
  const round = type === 'round'
  const radius = round ? width / 2 : type === 'booth' ? 7 : 4
  const bevel = 0.32
  const steps = round ? 24 : 16
  const outline = []
  for (let quarter = 0; quarter < 4; quarter++) {
    const x = (width / 2 - radius) * (quarter < 2 ? 1 : -1)
    const z = (depth / 2 - radius) * (quarter === 1 || quarter === 2 ? -1 : 1)
    // A rectangle needs both tangent points of each straight edge.
    for (let i = 0; i < steps + (round ? 0 : 1); i++) {
      const angle = (quarter + i / steps) * (Math.PI / 2)
      outline.push([x, z, Math.sin(angle), Math.cos(angle)])
    }
  }

  const positions = []
  const normals = []
  const indices = []
  const count = outline.length
  const rollSteps = 4
  for (const side of [-1, 1]) {
    const centre = side < 0 ? -1 + bevel : -bevel
    for (let step = 0; step <= rollSteps; step++) {
      const angle = ((step / rollSteps + (side < 0 ? -1 : 0)) * Math.PI) / 2
      const outward = Math.cos(angle)
      const up = Math.sin(angle)
      const r = radius - bevel + bevel * outward
      const first = positions.length / 3
      for (const [x, z, nx, nz] of outline) {
        positions.push(x + nx * r, centre + bevel * up, z + nz * r)
        normals.push(nx * outward, up, nz * outward)
      }
      if (first === 0) continue
      for (let i = 0; i < count; i++) {
        const a = first + i
        const b = first + ((i + 1) % count)
        indices.push(a - count, b - count, a, b - count, b, a)
      }
    }
  }
  const last = positions.length / 3 - count
  const bottom = last + count
  const top = bottom + 1
  positions.push(0, -1, 0, 0, 0, 0)
  normals.push(0, -1, 0, 0, 1, 0)
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    indices.push(bottom, j, i, top, last + i, last + j)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  geometry.userData.tabletop = true
  return geometry
}

// Short arcs roll the original foot into its shoulder and stem. The bottom
// radius is also the contact stamped into the existing occlusion texture.
export function pedestal() {
  const foot = turned(
    [
      [6.35, 0],
      [6.57, 0.06],
      [6.74, 0.22],
      [6.8, 0.42],
      [6.8, 0.65],
      [6.74, 0.86],
      [6.56, 1.03],
      [6.27, 1.12],
      [3.4, 1.39],
      [3.1, 1.48],
      [2.92, 1.68],
      [2.82, 1.98],
      [2.68, 2.13],
      [2.35, 2.18],
    ],
    64,
  )
  foot.normalizeNormals()
  foot.userData.contacts = [[0, 0, 6.35]]
  return foot
}

// A single padded screen with eight gently fluted panels on each face.
export function screen() {
  const geometry = new T.BoxGeometry(1, 1, 1, 24, 1, 1)
  const { position } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const panel = Math.round((position.getX(i) + 0.5) * 24)
    if (panel % 3 === 0) position.setZ(i, position.getZ(i) * 0.77)
  }
  geometry.computeVertexNormals()
  return geometry
}

// Keep both gold bands at full height. Only their last two units taper
// into the side trim, so the gold surfaces never overlap in the same plane.
export function rearTrim() {
  const trim = new T.BoxGeometry(1, 1, 1, 3, 1, 1)
  const { position } = trim.attributes
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    if (Math.abs(x) === 0.5) position.setY(i, position.getY(i) * 0.94)
    else position.setX(i, Math.sign(x) * 0.48)
  }
  return trim
}
