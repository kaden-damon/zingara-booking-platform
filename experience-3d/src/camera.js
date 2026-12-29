import { architecture as a, perspective } from './model.js'

const { cx, cy } = a
const { sin, cos, hypot, atan2, PI } = Math
const deg = PI / 180
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
export function orbit(x, y, z, distance, yaw, pitch, fov) {
  return {
    x: x + distance * sin(yaw) * cos(pitch),
    y: y + distance * sin(pitch),
    z: z + distance * cos(yaw) * cos(pitch),
    distance,
    yaw,
    pitch,
    fov,
  }
}

function overview({ w, h, height }, explore) {
  // Turn the runway along the long axis of a portrait screen. A shallower
  // angle in landscape makes space for both wings without cutting the rim.
  const portrait = w < h
  const [yaw, pitch, x, y, z] = !explore
    ? [0.42, 0.97, cx + 166, 20, cy + 48]
    : portrait
      ? [PI / 2, 1.25, cx + 148, 20, cy]
      : [0.18, clamp(1.28 - 0.29 * w / h, 0.61, 1.02), cx + 150, -15, cy + 30]
  const fov = 31
  // Fit the circular shell and raised balcony corners in the unobscured frame.
  const hull = Array.from({ length: 64 }, (_, i) => [
    cx + a.radius * cos((i * PI) / 32),
    cy + a.radius * sin((i * PI) / 32),
  ])
  for (const end of [a.balcony.top, a.lowerBottom]) hull.push([a.balcony.right, end], [a.roofJoin, end])
  let distance = 0
  for (const [px, pz] of hull)
    for (const py of [-30, 118]) {
      const right = (px - x) * cos(yaw) - (pz - z) * sin(yaw)
      const forward = (px - x) * sin(yaw) + (pz - z) * cos(yaw)
      const up = (py - y) * cos(pitch) - forward * sin(pitch)
      const depth = (py - y) * sin(pitch) + forward * cos(pitch)
      distance = Math.max(
        distance,
        depth + (Math.max(Math.abs(right) / w, Math.abs(up) / h) * height) / Math.tan((fov * deg) / 2),
      )
    }
  return orbit(x, y, z, distance, yaw, pitch, fov)
}

export function preset(zone, view, frame) {
  if (!zone) return overview(frame, view === 'explore')
  const { table: t, chair: p } = perspective(zone)
  const yaw = atan2(p.x - cx, p.y - cy)
  const narrow = frame.w / frame.h < 0.95
  if (view === 'guest') {
    const eye = zone.level + (zone.eyeHeight ?? 26)
    return {
      x: p.x,
      y: eye,
      z: p.y,
      distance: 0,
      yaw,
      pitch: atan2(eye - 17, hypot(p.x - cx, p.y - cy)),
      fov: narrow ? 74 : zone.id === 'golden-circle' ? 64 : 51,
    }
  }
  if (view === 'table') {
    const compact = frame.h < frame.height * 0.54
    if (t.type === 'booth') {
      // Look in from the open aisle. The rear screen would hide the near
      // chairs with a longer version of the stage-facing shot. Fit both
      // radial dividers inside the usable frame above/beside the card.
      const span = Math.max(170 / frame.w, 124 / frame.h) * frame.height
      const distance = Math.max(215, span / (2 * Math.tan(42 * deg)))
      const fov = (2 * Math.atan(span / (2 * distance))) / deg
      return orbit(
        t.x - 5,
        zone.level + (compact ? 2 : 14),
        t.y - (compact ? 21 : 13),
        distance,
        PI - 0.08,
        0.62,
        fov,
      )
    }
    // Keep the near corners above the controls. The long balcony table
    // needs extra width in portrait and a pivot closer to its near end.
    const balcony = zone.id === 'royal-balcony'
    const fov = compact ? 80 : narrow ? 77 : 62
    const focal = frame.height / (2 * Math.tan((fov * deg) / 2))
    let distance = compact ? 118 : 105
    if (balcony) distance = 66 + focal * Math.max(140 / frame.w, (compact ? 150 : 108) / frame.h)
    else if (narrow && zone.id === 'middle-ring') distance = Math.max(distance, 28 + (64 * focal) / frame.w)
    return orbit(
      t.x + (balcony ? 21 : 0),
      zone.level + (compact ? 4 : 15),
      t.y,
      distance,
      yaw - 0.13,
      balcony ? 0.43 : 0.51,
      fov,
    )
  }
  const distance = zone.id === 'royal-balcony' ? 675 : 630
  return orbit(
    t.x - 68 * sin(yaw),
    zone.level + 10,
    t.y - 68 * cos(yaw),
    (distance * frame.height) / frame.h,
    yaw + 0.3,
    0.86,
    45,
  )
}

export function adjust(pose, dx, dy, zoom) {
  const { x, y, z, distance: d, yaw, pitch, fov } = pose
  const look = d < 1
  const angle = yaw + dx
  const tilt = clamp(pitch + dy, look ? -0.93 : 0.15, look ? 1.12 : PI / 2 - 0.002)
  return orbit(
    x - d * sin(yaw) * cos(pitch),
    y - d * sin(pitch),
    z - d * cos(yaw) * cos(pitch),
    d,
    angle,
    tilt,
    clamp(fov * zoom, look ? 28 : 10, look ? 91 : 84),
  )
}

// Interpolate the point of interest and the camera's offset from it.
// Interpolating world positions and camera angles separately can leave the
// stage off-screen halfway through a long climb from the guest perspective.
function focus(pose) {
  // For an eye-level start, track the stage when looking at it. Shorten
  // the pivot if the guest has turned away so the flight stays in the tent.
  const towardStage = (pose.x - cx) * sin(pose.yaw) + (pose.z - cy) * cos(pose.yaw)
  const radius = pose.distance || Math.max(100, towardStage * cos(pose.pitch))
  const horizontal = radius * cos(pose.pitch)
  const vertical = radius * sin(pose.pitch)
  return {
    x: pose.x - horizontal * sin(pose.yaw),
    y: pose.y - vertical,
    z: pose.z - horizontal * cos(pose.yaw),
    horizontal,
    vertical,
  }
}

export function between(from, to, t) {
  if (t <= 0) return from
  if (t >= 1) return to
  const s = t * t * (3 - 2 * t)
  const mix = (start, end) => start + (end - start) * s
  const start = focus(from)
  const end = focus(to)
  const arc = atan2(sin(to.yaw - from.yaw), cos(to.yaw - from.yaw))
  const span = hypot(to.x - from.x, to.z - from.z)
  const horizontal = mix(start.horizontal, end.horizontal)
  const vertical = mix(start.vertical, end.vertical) + Math.min(100, span * 0.12) * sin(PI * s)
  return orbit(
    mix(start.x, end.x),
    mix(start.y, end.y),
    mix(start.z, end.z),
    hypot(horizontal, vertical),
    from.yaw + arc * s,
    atan2(vertical, horizontal),
    mix(from.fov, to.fov),
  )
}
