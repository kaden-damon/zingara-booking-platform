import * as T from 'three'
import { architecture as a, zones } from './model.js'

// This is only a carrier for the stroke shader. Keep fragments off unrelated
// rings and the centre of the stage. Both halves share one indexed surface.
function surface(band) {
  const position = []
  const index = []
  const margin = 16
  for (const sign of [-1, 1]) {
    function pair(x0, y0, x1, y1, first) {
      const i = position.length / 3
      position.push(x0, 0, sign * y0, x1, 0, sign * y1)
      if (!first) index.push(i - 2, i - 1, i, i - 1, i + 1, i)
    }
    if (band) {
      const inner = band.inner - margin
      const outer = band.outer + margin
      for (let i = 0; i <= 32; i++) {
        const x = Math.cos((i * Math.PI) / 32)
        const y = Math.sin((i * Math.PI) / 32)
        pair(x * inner, y * inner, x * outer, y * outer, i === 0)
      }
    } else {
      const b = a.balcony
      const left = b.innerLeft - a.cx - margin
      const right = b.right - b.inset - a.cx + margin
      const near = a.lowerTop + b.inset - a.cy - margin
      const far = a.lowerBottom - b.inset - a.cy + margin
      pair(left, near, right, near, true)
      pair(left, far, right, far, false)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setIndex(index)
  return geometry
}

// Signed distance gives continuous arcs, end caps and rounded corners in
// Studio coordinates. The same pass draws an antialiased core and soft halo.
const vertexShader = `
  varying vec2 point;
  void main() {
    point = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`
const fragmentShader = `
  varying vec2 point;
  uniform vec2 extent, edge, centre;
  uniform float runway, focus, fade;
  uniform vec3 tint;

  void main() {
    vec2 p = vec2(point.x, abs(point.y));
    #ifdef WINGS
      vec2 sides = abs(p - centre) - extent;
    #else
      float arc = abs(length(p) - extent.x) - extent.y;
      float end = dot(abs(p), edge);
      // Studio clips the west end of the inner ring against the runway.
      if (p.x < 0.) end = max(end, runway - p.y);
      vec2 sides = vec2(arc, end);
    #endif
    vec2 q = sides + 6.;
    float signedDistance = min(max(q.x, q.y), 0.) + length(max(q, 0.)) - 6.;
    float pixel = clamp(fwidth(signedDistance), .01, 4.);
    float distanceToEdge = abs(signedDistance);
    float radius = max(.9, .72 * pixel) * (1. + .55 * focus);
    float core = 1. - smoothstep(radius - .55 * pixel, radius + .55 * pixel, distanceToEdge);
    float halo = exp2(-distanceToEdge / 3.) * (1. - smoothstep(10., 14., distanceToEdge));
    float opacity = mix(halo * (.15 + .49 * focus), .93 + .07 * focus, core);
    #ifdef INNER_FILL
      // Behind the stage the upper return must use real depth, including
      // its halo. Leave the approved lower return and visible pass intact.
      if (point.y < 0.) discard;
    #endif
    gl_FragColor = vec4(mix(tint, vec3(1.), .22 * core * focus), opacity * fade);
  }
`

export function createBoundaries(scene) {
  const b = a.balcony
  const width = b.right - b.inset - b.innerLeft
  const height = b.bottom - b.top - 2 * b.inset
  const centre = new T.Vector2(b.innerLeft + width / 2 - a.cx, a.lowerTop + b.inset + height / 2 - a.cy)
  const angle = T.MathUtils.degToRad(a.angle)
  const edge = new T.Vector2(Math.sin(angle), -Math.cos(angle))
  const layers = new Map()

  for (const { id, color, level } of zones) {
    const band = a.bands.find((item) => item.id === id)
    const geometry = surface(band)
    const extent = band
      ? new T.Vector2((band.outer + band.inner) / 2, (band.outer - band.inner) / 2)
      : new T.Vector2(width / 2, height / 2)
    const base = new T.Color(color).convertLinearToSRGB()
    const dim = base.clone().lerp(new T.Color().setScalar(0.75), 0.8).multiplyScalar(0.18)
    const tint = { value: base.clone() }
    const focus = { value: 0 }

    // Depth tests are complementary. Only the overhead map fills gaps behind
    // rails, dividers and tabletops. Interior cameras keep physical occlusion.
    for (const occluded of [false, true]) {
      const material = new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        defines: !band ? { WINGS: 1 } : occluded && id === 'golden-circle' ? { INNER_FILL: 1 } : {},
        uniforms: {
          centre: { value: centre },
          extent: { value: extent },
          edge: { value: edge },
          runway: { value: a.runwayHalfHeight },
          tint,
          focus,
          fade: { value: 1 },
        },
        depthFunc: occluded ? T.GreaterDepth : T.LessEqualDepth,
        depthWrite: false,
        transparent: true,
        side: T.DoubleSide,
        forceSinglePass: true,
      })
      const mesh = new T.Mesh(geometry, material)
      mesh.position.set(a.cx, level + 0.4, a.cy)
      mesh.renderOrder = 3
      mesh.visible = !occluded
      scene.add(mesh)
      if (occluded) layers.set(id, { mesh, base, dim, tint, focus })
    }
  }

  return (id, emphasis, overhead) => {
    const { mesh, base, dim, tint, focus } = layers.get(id)
    tint.value.copy(base).lerp(dim, Math.max(0, -emphasis))
    focus.value = Math.max(0, emphasis)
    mesh.visible = overhead > 0
    mesh.material.uniforms.fade.value = overhead
  }
}
