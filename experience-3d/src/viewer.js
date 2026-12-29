import * as T from 'three'
import { architecture as a, zones } from './model.js'
import { preset, adjust, between, clamp } from './camera.js'
import { batches } from './mesh.js'
import { createBoundaries } from './boundaries.js'
import { seating } from './seating.js'
import { venue } from './venue.js'

function lightScene(scene, compact) {
  scene.add(new T.HemisphereLight(0xffeef1, 0xb9a7c5, 0.8))
  const key = new T.DirectionalLight(0xfff1e2, 1.7)
  key.position.set(a.cx - 420, 830, a.cy - 360)
  key.target.position.set(a.cx, 0, a.cy)
  Object.assign(key.shadow.camera, { left: -940, right: 940, bottom: -900, top: 900, far: 2200 })
  key.shadow.mapSize.setScalar(compact ? 1024 : 2048)
  key.shadow.intensity = 0.76
  key.shadow.bias = -0.00007
  key.shadow.normalBias = 0.16
  key.castShadow = true
  scene.add(key, key.target)
  const rim = new T.DirectionalLight(0xffdeab, 0.65)
  rim.position.set(1, 0.43, 0.65)
  scene.add(rim)
  const glow = new T.PointLight(0xffe3ac, 48000, 480, 2)
  glow.position.set(a.cx, 182, a.cy)
  scene.add(glow)
  const curtain = new T.PointLight(0xffb857, 26000, 390, 2)
  curtain.position.set(a.runwayJoin + 90, 112, a.cy)
  scene.add(curtain)
}

export function createViewer({ canvas, frame, select, onHover, onLoss, reduced }) {
  const controller = new AbortController()
  const { signal } = controller
  const listen = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { signal, ...opts })
  let skipMotion = reduced.matches
  listen(reduced, 'change', (event) => {
    skipMotion = event.matches
    if (skipMotion) invalidate()
  })
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'low-power',
  })
  const compact =
    matchMedia('(pointer: coarse)').matches ||
    navigator.hardwareConcurrency <= 4 ||
    navigator.deviceMemory <= 4
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.025
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(40, 1, 0.8, 10000)
  lightScene(scene, compact)
  const builder = batches(scene, compact)
  const boundary = createBoundaries(scene)
  seating(builder)
  const tent = venue(scene, builder, invalidate)
  tent.traverse((obj) => {
    if (obj.material) obj.material.transparent = true
  })
  const { adjust: shade, dispose: releaseTextures, targets } = builder.finish()
  const ray = new T.Raycaster()
  let pose, flight, viewport, zone, view, hover, handle, lastFrame
  const factors = Object.fromEntries(zones.map(({ id }) => [id, 0]))

  // The renderer always covers the canvas. Only the projection shifts as the
  // controls move. Read the destination once, never resize a buffer mid-flight.
  let offset
  function measure() {
    const { width, height } = canvas.getBoundingClientRect()
    const area = frame.getBoundingClientRect()
    if (!width || !height || !area.width || !area.height) return false
    const x = (width - area.width) / 2 - area.left
    const y = (height - area.height) / 2 - area.top
    if (width !== viewport?.width || height !== viewport.height) {
      renderer.setPixelRatio(
        Math.min(devicePixelRatio, 2, Math.sqrt((compact ? 1600000 : 2600000) / (width * height))),
      )
      renderer.setSize(width, height, false)
    } else if (
      area.width === viewport.w && area.height === viewport.h && x === viewport.x && y === viewport.y
    ) return false
    viewport = { width, height, w: area.width, h: area.height, x, y }
    return true
  }
  function resize() {
    if (!measure()) return
    offset = viewport
    pose = preset(zone, view, viewport)
    delete canvas.dataset.adjusted
    flight = null
    invalidate()
  }
  function invalidate() {
    if (!handle && !signal.aborted) handle = requestAnimationFrame(draw)
  }
  function applyCamera() {
    camera.near = Math.max(0.75, pose.y * 0.012)
    camera.position.set(pose.x, pose.y, pose.z)
    camera.rotation.set(-pose.pitch, pose.yaw, 0, 'YXZ')
    camera.fov = pose.fov
    const { width, height } = viewport
    camera.setViewOffset(width, height, offset.x, offset.y, width, height)
    camera.updateMatrixWorld()
  }
  function draw(now) {
    handle = null
    if (!pose) return
    if (flight) {
      const progress = skipMotion ? 1 : clamp((now - flight.start) / flight.duration, 0, 1)
      const t = progress * progress * (3 - 2 * progress)
      if (!flight.manual) {
        pose = between(flight.from, flight.to, progress)
        // Clear the near balcony corner during the portrait quarter-turn.
        if (flight.turn && progress > 0 && progress < 1)
          pose = adjust(pose, 0, 0, 1 + 0.19 * Math.sin(Math.PI * t))
      }
      offset = {
        x: flight.offset.x + (viewport.x - flight.offset.x) * t,
        y: flight.offset.y + (viewport.y - flight.offset.y) * t,
      }
      if (progress < 1) invalidate()
      else flight = null
    }
    const fade = skipMotion ? 1 : 1 - Math.exp(-Math.min(50, now - (lastFrame || now - 16)) / 88)
    const active = hover || zone?.id
    // Fade out the map's visibility through railings when descending to a real sightline.
    const overhead = clamp((pose.y - 185) / 190, 0, 1) * clamp((pose.pitch - 0.48) / 0.3, 0, 1)
    let attention = 0
    for (const { id } of zones) {
      const target = active ? (active === id ? 1 : -1) : 0
      factors[id] += (target - factors[id]) * fade
      if (Math.abs(factors[id] - target) > 0.004) invalidate()
      else factors[id] = target
      shade(id, factors[id])
      // A muted boundary must never project over the highlighted structure.
      boundary(id, factors[id], overhead * Math.min(1, 1 + factors[id]))
      attention = Math.max(attention, Math.abs(factors[id]))
    }
    shade(null, -0.34 * attention)
    lastFrame = now
    applyCamera()
    tent.visible = pose.y < 215 && pose.distance < 700
    if (tent.visible) {
      const fadeIn = clamp((215 - pose.y) / 67, 0, 1)
      tent.traverse((obj) => {
        if (!obj.material) return
        obj.material.opacity = fadeIn
        if (obj.material.uniforms?.fade) obj.material.uniforms.fade.value = fadeIn
      })
    }
    renderer.render(scene, camera)
    const state = flight ? 'true' : 'false'
    if (canvas.dataset.moving !== state) canvas.dataset.moving = state
  }
  function move(nextZone, nextView, explore) {
    clearHover()
    const turn = !zone && !nextZone && !canvas.hasAttribute('data-adjusted') &&
      (view === 'explore') !== explore
    delete canvas.dataset.adjusted
    zone = nextZone
    view = explore ? 'explore' : nextView
    measure()
    if (!viewport) return
    const to = preset(zone, view, viewport)
    if (pose && !skipMotion && (
      offset.x !== viewport.x || offset.y !== viewport.y ||
      Object.keys(to).some((key) => Math.abs(to[key] - pose[key]) > 0.001)
    )) {
      flight = {
        from: pose,
        to,
        offset,
        turn: turn && Math.abs(to.yaw - pose.yaw) > 1,
        start: performance.now(),
        duration: !zone || view === 'zone' ? 1300 : 1050,
      }
    } else {
      pose = to
      offset = viewport
      flight = null
    }
    invalidate()
  }
  function change(dx = 0, dy = 0, zoom = 1) {
    if (!pose) return
    clearHover()
    // Direct manipulation takes over the orbit, while the panel offset
    // finishes centring. Never strand the projection between layouts.
    if (flight) flight.manual = true
    canvas.dataset.adjusted = ''
    pose = adjust(pose, dx, dy, zoom)
    invalidate()
  }
  function pick(x, y) {
    if (flight || view === 'guest' || view === 'table') return
    if (handle) applyCamera()
    ray.setFromCamera({ x: (2 * x) / viewport.width - 1, y: 1 - (2 * y) / viewport.height }, camera)
    const hit = ray.intersectObjects(targets, false)[0]
    return hit?.object.userData.zones[hit.instanceId]
  }
  function clearHover() {
    if (hover) {
      hover = null
      onHover()
      canvas.style.cursor = ''
      invalidate()
    }
  }

  const points = new Map()
  let start,
    drag = false
  const dist = () => {
    const [p, q] = points.values()
    return Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY)
  }
  listen(canvas, 'pointerdown', (e) => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    points.set(e.pointerId, e)
    start = e
    drag = points.size > 1
    clearHover()
  })
  listen(canvas, 'pointermove', (e) => {
    const prev = points.get(e.pointerId)
    if (!prev) {
      if (points.size || e.pointerType !== 'mouse') return
      const id = pick(e.clientX, e.clientY)
      if (id) {
        if (hover !== id) invalidate()
        hover = id
        onHover(id, e.clientX, e.clientY)
        canvas.style.cursor = 'pointer'
      } else clearHover()
      return
    }
    if (!drag && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 5) return
    drag = true
    const pinch = points.size === 2 ? dist() : 0
    points.set(e.pointerId, e)
    if (pinch > 0) change(0, 0, pinch / Math.max(1, dist()))
    else if (points.size === 1) {
      const speed = 3 / Math.min(viewport.width, viewport.height)
      change((prev.clientX - e.clientX) * speed, (e.clientY - prev.clientY) * speed)
    }
  })
  listen(canvas, 'pointerup', (e) => {
    if (points.delete(e.pointerId) && !drag) {
      const id = pick(e.clientX, e.clientY)
      if (id) select(id)
    }
  })
  for (const event of ['pointercancel', 'lostpointercapture'])
    listen(canvas, event, (e) => points.delete(e.pointerId))
  listen(canvas, 'pointerleave', clearHover)
  listen(
    canvas,
    'wheel',
    (e) => {
      e.preventDefault()
      change(0, 0, Math.exp(clamp(e.deltaY * (e.deltaMode ? 0.04 : 0.0015), -0.23, 0.23)))
    },
    { passive: false },
  )
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  observer.observe(frame)
  listen(canvas, 'webglcontextlost', onLoss)
  resize()

  function dispose() {
    controller.abort()
    observer.disconnect()
    cancelAnimationFrame(handle)
    scene.traverse((obj) => {
      obj.geometry?.dispose()
      for (const m of [].concat(obj.material ?? [])) {
        m.map?.dispose()
        m.dispose()
      }
      if (obj.isInstancedMesh) obj.dispose()
      obj.shadow?.dispose()
    })
    releaseTextures()
    renderer.dispose()
  }
  return {
    move,
    change,
    dispose,
    highlight(id) {
      hover = id
      invalidate()
    },
  }
}
