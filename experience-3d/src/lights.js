import * as T from 'three'
import { architecture as a, getZone, tableHeight } from './model.js'

// Each zone shares one batch of small practical lights. The glows
// scale with distance and test against the furniture and balcony depth.
export function halos(positions, zone) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  const material = new T.ShaderMaterial({
    uniforms: {
      height: { value: 1 },
      fade: { value: 1 },
      tableHeight: { value: zone ? getZone(zone).level + tableHeight : 0 },
    },
    vertexShader: `
      uniform float height,tableHeight;
      varying vec2 clearance;
      void main() {
        vec4 p=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*p;
        float pixelsPerUnit=.5*height*projectionMatrix[1][1]/-p.z;
        gl_PointSize=clamp(30.*pixelsPerUnit,3.,180.);
        // A flat sprite otherwise meets the tabletop along a sharp horizontal
        // line. Feather before that intersection, keeping real depth testing.
        clearance=tableHeight>0.
          ? vec2(position.y-tableHeight,gl_PointSize*modelViewMatrix[1][1]/pixelsPerUnit)
          : vec2(4.,0.);
      }`,
    fragmentShader: `
      uniform float fade;
      varying vec2 clearance;
      void main() {
        float attenuation=smoothstep(0.,4.,clearance.x+(.5-gl_PointCoord.y)*clearance.y);
        float d=length(gl_PointCoord-.5)*2.;
        gl_FragColor=vec4(1.,.48,.12,fade*attenuation*(.46*pow(max(0.,1.-d),3.)+.23*exp(-d*d*48.)));
      }`,
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
  })
  const points = new T.Points(geometry, material)
  const size = new T.Vector2()
  points.onBeforeRender = (renderer) => {
    material.uniforms.height.value = renderer.getDrawingBufferSize(size).y
  }
  return points
}

// Two very soft shafts of light frame the stage from inside the tent.
// All fixtures and atmospheric effects are static, without post-processing.
export function stageLights(shell) {
  const { cx, cy } = a
  const beam = new T.CylinderGeometry(4, 53, 1, 32, 1, true)
  const light = new T.ShaderMaterial({
    uniforms: { fade: { value: 1 } },
    vertexShader: `
      varying vec3 normalDir,eyeDir;
      varying float t;
      void main() {
        vec4 p=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*p;
        normalDir=normalMatrix*normal;
        eyeDir=-p.xyz;
        t=uv.y;
      }`,
    fragmentShader: `
      uniform float fade;
      varying vec3 normalDir,eyeDir;
      varying float t;
      void main() {
        float strength=abs(dot(normalize(normalDir),normalize(eyeDir)));
        gl_FragColor=vec4(1.,.73,.37,fade*strength*(.09+.32*pow(t,3.)));
      }`,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  for (const dir of [-1, 1]) {
    const top = new T.Vector3(cx + dir * 132, 245, cy)
    const bottom = new T.Vector3(cx - dir * 20, 14, cy)
    const cone = new T.Mesh(beam, light)
    cone.position.lerpVectors(top, bottom, 0.5)
    cone.scale.y = top.distanceTo(bottom)
    cone.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), top.sub(bottom).normalize())
    shell.add(cone)
  }

  const string = [],
    lamps = []
  for (let i = 0; i < 18; i++) {
    const phi = (i * Math.PI) / 9
    for (let j = 0; j <= 26; j++) {
      const t = j / 26,
        r = 134 + 750 * t
      const p = [cx + r * Math.cos(phi), 251 - 48 * t - 67 * Math.sin(Math.PI * t), cy + r * Math.sin(phi)]
      if (j > 0) string.push(...p)
      if (j < 26) string.push(...p)
      if (j % 2 === 0) lamps.push(...p)
    }
  }
  const cableGeometry = new T.BufferGeometry()
  cableGeometry.setAttribute('position', new T.Float32BufferAttribute(string, 3))
  shell.add(new T.LineSegments(cableGeometry, new T.LineBasicMaterial({ color: 0x8f5c38 })))
  const bulbs = new T.InstancedMesh(
    new T.SphereGeometry(1.75, 6, 4),
    new T.MeshBasicMaterial({ color: 0xffe7a7 }),
    lamps.length / 3,
  )
  for (let i = 0; i < lamps.length; i += 3)
    bulbs.setMatrixAt(i / 3, new T.Matrix4().makeTranslation(lamps[i], lamps[i + 1], lamps[i + 2]))
  shell.add(bulbs, halos(lamps))
}
