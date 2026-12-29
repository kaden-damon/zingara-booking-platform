import * as T from 'three'
import { stageLights } from './lights.js'
import { architecture as a } from './model.js'
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js'
import { box, disc, orb, paths, slab, rad } from './mesh.js'

const { cx, cy, radius, stageRadius: r, runwayHalfHeight: half } = a
const brass = '#b68a49'
const light = '#ffe9a8'
const velvet = '#73182b'

// A hanging velvet panel. Deep regular folds at the pelmet relax towards the hem.
function drape() {
  const curtain = new T.PlaneGeometry(144, 130, 144, 10)
  const points = curtain.attributes.position
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i),
      y = points.getY(i),
      t = (65 - y) / 130
    const phase = x * 0.66 + 0.65 * Math.sin(x * 0.14) * t
    points.setXYZ(
      i,
      x,
      y + 0.85 * Math.sin(phase) * t,
      3.4 * Math.cos(phase) + 0.8 * Math.cos(phase * 2) + 1.4 * t,
    )
  }
  curtain.rotateY(Math.PI / 2)
  curtain.computeVertexNormals()
  return curtain
}

function ring(scene, radius, y, thickness, tint) {
  const rim = new T.Mesh(
    new T.TorusGeometry(radius, thickness, 6, 128),
    new T.MeshBasicMaterial({ color: tint, toneMapped: false }),
  )
  rim.rotation.x = Math.PI / 2
  rim.position.set(cx, y, cy)
  scene.add(rim)
}

function artwork(scene, invalidate) {
  // Rasterise the original vector into a sized surface before GPU upload.
  // The brand SVG has a viewBox only, without intrinsic pixel dimensions.
  const image = new Image()
  image.onload = () => {
    const art = document.createElement('canvas')
    art.width = 1024
    art.height = 840
    art.getContext('2d').drawImage(image, 0, 0, art.width, art.height)
    const crest = new T.CanvasTexture(art)
    crest.colorSpace = T.SRGBColorSpace
    crest.anisotropy = 4
    const badge = new T.Mesh(
      new T.PlaneGeometry(r * 1.65, r * 1.35),
      new T.MeshBasicMaterial({ map: crest, toneMapped: false, transparent: true, depthWrite: false }),
    )
    badge.position.set(cx, 14, cy)
    badge.rotation.x = -Math.PI / 2
    scene.add(badge)
    invalidate()
  }
  image.src = './crest.svg'

  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 192
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffe2a1'
  ctx.font = 'bold 92px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('S T A G E', 384, 96)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  const label = new T.Mesh(
    new T.PlaneGeometry(205, 51),
    new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  )
  label.rotation.x = -Math.PI / 2
  label.position.set((a.stageJoin + a.runwayJoin) / 2 + 26, 13.5, cy)
  scene.add(label)
}

export function venue(scene, { put, line }, invalidate) {
  put(null, slab(paths(a.floor), 28), '#191820', 0, -1, 0, 1, 1, 1, 0, 'floor')
  put(null, slab(paths(a.stageRunway), 15), '#38242d', 0, 13, 0, 1, 1, 1, 0, 'wood')
  put(null, new T.CylinderGeometry(r, r, 2, 120), '#1d101c', cx, 12.6, cy, 1, 1, 1, 0, 'wood')
  for (const y of [2, 10.8]) {
    const lip = new T.TorusGeometry(r, 0.9, 8, 120).rotateX(Math.PI / 2)
    put(null, lip, brass, cx, y, cy, 1, 1, 1, 0, 'brass')
  }
  ring(scene, r, 13.6, 1.6, '#ffd678')
  ring(scene, r - 9, 13.65, 0.6, brass)
  artwork(scene, invalidate)
  for (let i = 0; i < 44; i++) {
    const phi = (i * Math.PI) / 22
    put(
      null,
      orb,
      light,
      cx + (r - 4.5) * Math.cos(phi),
      13.85,
      cy + (r - 4.5) * Math.sin(phi),
      1.55,
      1,
      1.55,
      0,
      true,
    )
  }
  for (const sign of [-1, 1]) {
    const edge = cy + sign * half
    line(null, brass, a.runwayJoin, edge, a.stageJoin, edge, 13, 2, 3, 'brass')
    line(null, brass, a.runwayJoin, edge, a.stageJoin, edge, 2, 1.5, 2, 'brass')
    for (let x = a.runwayJoin + 8; x < a.stageJoin; x += 17)
      put(null, orb, light, x, 14, edge - sign * 4, 1.65, 1.25, 1.65, 0, true)
  }

  // A simple proscenium at the closed end of the runway.
  const rear = a.runwayJoin + 7
  put(null, box, '#240c1a', rear - 6, 72, cy, 7, 146, 148)
  put(null, drape(), '#990e28', rear + 4, 78, cy, 1, 1, 1, 0, 'velvet')
  for (let i = -10; i <= 10; i++) {
    const z = cy + 7 * i
    put(null, orb, light, rear + 11, 146, z, 2.1, 2.1, 2.1, 0, true)
  }
  put(null, box, brass, rear, 140, cy, 18, 13, 157, 0, 'brass')
  put(null, box, velvet, rear, 132, cy, 20, 12, 156, 0, 'velvet')
  for (const sign of [-1, 1]) {
    put(null, disc, brass, rear + 10, 74, cy + sign * 73, 4, 148, 4, 0, 'brass')
    for (let i = 0; i < 12; i++)
      put(null, orb, light, rear + 14, 16 + i * 11, cy + sign * 73, 1.7, 1.7, 1.7, 0, true)
  }

  // Keep the low cutaway rim in every camera, including the balcony returns.
  const perimeter = new SVGLoader()
  const wall = perimeter
    .parse('<svg><path d="' + a.perimeter + '"/></svg>')
    .paths[0].subPaths[0].getPoints(128)
  for (let i = 1; i < wall.length; i++) {
    const p = wall[i - 1],
      q = wall[i]
    line(null, '#451727', p.x, p.y, q.x, q.y, 18, 40, 7, 'velvet')
    line(null, brass, p.x, p.y, q.x, q.y, 38, 2, 8, 'brass')
    if (i % 3 === 0) put(null, orb, light, p.x, 40, p.y, 2, 2, 2, 0, true)
  }
  for (let deg = 52; deg < 316; deg += 13.8) {
    if (Math.abs(deg - 180) < 10) continue
    const x = cx + radius * Math.cos(deg * rad),
      z = cy + radius * Math.sin(deg * rad)
    put(null, disc, brass, x, 50, z, 3.3, 100, 3.3, 0, 'brass')
    put(null, disc, '#4d2633', x, 52, z, 4, 8, 4)
    put(null, orb, light, x, 102, z, 4, 4, 4, 0, true)
  }

  return tent(scene)
}

// Inside-only striped canvas, with a central ring above the stage. The camera
// can fly through the open cutaway without clipping a roof or hiding the floor.
function tent(scene) {
  const shell = new T.Group()
  scene.add(shell)
  const panels = 36,
    folds = 8
  const segments = panels * folds
  for (const [geo, colors] of [
    [new T.CylinderGeometry(100, 900, 212, segments, 1, true), ['#341326', '#1d101e']],
    [new T.CylinderGeometry(900, 900, 224, segments, 1, true), ['#200e18', '#110d18']],
  ]) {
    // Shade towards the eaves and vary the fabric panels with vertex colour.
    const triangles = geo.toNonIndexed()
    geo.dispose()
    const shades = []
    for (let i = 0; i < triangles.attributes.position.count; i++) {
      const py = triangles.attributes.position.getY(i)
      // Curved highlights between seams keep the original 36 aubergine stripes.
      const u = triangles.attributes.uv.getX(i) * panels
      const wave = Math.sin(Math.PI * u) ** 2
      const shade = new T.Color(colors[Math.floor(i / (6 * folds)) % 2])
      shade.multiplyScalar(0.57 + 0.56 * wave + 0.15 * Math.sin(2 * Math.PI * u))
      if (geo.parameters.radiusTop === 900) {
        const radius = 1 - 0.004 * wave
        const p = triangles.attributes.position
        p.setXYZ(i, p.getX(i) * radius, py, p.getZ(i) * radius)
      }
      shades.push(
        ...shade
          .multiplyScalar(geo.parameters.radiusTop === 100 ? (py > 0 ? 2 : 0.55) : py > 0 ? 0.76 : 0.31)
          .toArray(),
      )
    }
    triangles.setAttribute('color', new T.Float32BufferAttribute(shades, 3))
    const mesh = new T.Mesh(
      triangles,
      new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, toneMapped: false }),
    )
    mesh.position.set(cx, geo.parameters.radiusTop === 100 ? 318 : 100, cy)
    shell.add(mesh)
  }
  const cap = new T.Mesh(
    new T.CircleGeometry(101, 64),
    new T.MeshBasicMaterial({ color: '#251821', side: T.DoubleSide }),
  )
  cap.rotation.x = Math.PI / 2
  cap.position.set(cx, 424, cy)
  shell.add(cap)
  for (const [radius, height] of [
    [100, 422],
    [126, 255],
    [133, 250],
    [890, 210],
  ])
    ring(shell, radius, height, 1.6, brass)
  const bulb = new T.InstancedMesh(orb, new T.MeshBasicMaterial({ color: light }), 48)
  for (let i = 0; i < 48; i++) {
    const angle = (i * Math.PI) / 24
    bulb.setMatrixAt(
      i,
      new T.Matrix4()
        .makeScale(2.6, 2.6, 2.6)
        .setPosition(cx + 132 * Math.cos(angle), 247, cy + 132 * Math.sin(angle)),
    )
  }
  shell.add(bulb)
  stageLights(shell)
  return shell
}
