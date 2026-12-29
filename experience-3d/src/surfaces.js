import * as T from 'three'
import { zones, tables3D, architecture as a, proportions } from './model.js'

// Cache contact occlusion from the same 3D placements as the furniture,
// including the mirrored balcony settings. No screen-space pass.
function contacts(size) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const { x, y, width, height } = a.bounds
  ctx.scale(size / width, size / height)
  ctx.translate(-x, -y)
  ctx.fillStyle = '#fff'
  ctx.fillRect(x, y, width, height)
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  shade.addColorStop(0, 'rgba(0,0,0,.8)')
  shade.addColorStop(0.5, 'rgba(0,0,0,.52)')
  shade.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = shade
  function drop(px, pz, rx, rz, angle = 0) {
    ctx.save()
    ctx.translate(px, pz)
    ctx.rotate(angle)
    ctx.scale(rx, rz)
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  for (const t of tables3D) {
    const { w, h, chair } = proportions(t)
    drop(t.x, t.y, w * 0.75, h * 0.94, (t.rotation * Math.PI) / 180)
    const radius = 7 * Math.sqrt(chair[0] * chair[2])
    for (const p of t.chairs) drop(p.x, p.y, radius, radius)
  }
  // Concentrate occlusion at the support and feather out beyond its rim.
  // Keep even a thin leg visible on the smaller contact map.
  const foot = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  foot.addColorStop(0, 'rgba(0,0,0,.99)')
  foot.addColorStop(0.52, 'rgba(0,0,0,.93)')
  foot.addColorStop(0.76, 'rgba(0,0,0,.44)')
  foot.addColorStop(1, 'rgba(0,0,0,0)')
  function contact(x, z, radius) {
    const r = radius + Math.max(2.3, width / size)
    ctx.fillStyle = radius > 1 ? foot : shade
    drop(x, z, r, r)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  texture.anisotropy = 2
  return { texture, contact }
}

// Two channels of repeatable weave and grain. Mipmaps filter fine threads
// when the camera climbs, with no remote textures or per-frame generation.
function samples() {
  const n = 128,
    data = new Uint8Array(n * n * 4)
  let seed = 37
  const rand = () => (seed = (16807 * seed) % 2147483647) / 2147483647
  for (let y = 0; y < n; y++) {
    const grain = rand()
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4
      data[i] = rand() * 160 + ((x + y) % 2) * 94
      data[i + 1] = grain * 155 + rand() * 100
      data[i + 2] = rand() * 255
      data[i + 3] = 255
    }
  }
  const map = new T.DataTexture(data, n, n)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

const finishes = {
  brass: { roughness: 0.5, metalness: 0.72 },
  velvet: { roughness: 0.94 },
  linen: { roughness: 0.8 },
  floor: { roughness: 0.79 },
  wood: { roughness: 0.54, metalness: 0.08 },
}

// Match the dimming target in display space, after lighting and tone mapping.
// Apply it to luminous bulbs too, so no white pinpoints survive in muted zones.
const focusShader = `
  vec3 rgb=gl_FragColor.rgb;
  float grey=dot(rgb,vec3(.2126,.7152,.0722));
  vec3 quiet=mix(vec3(grey),rgb,.2)*.21;
  vec3 accent=mix(vec3(grey),rgb,1.12)*1.12+signature*(.04+.08*grey);
  gl_FragColor.rgb=mix(mix(rgb,quiet,max(0.,-focus)),accent,max(0.,focus));
`
const surfaceShader = `
  vec2 plane=worldPoint.xz+worldPoint.y*vec2(.73,1.);
  vec3 grain=texture2D(samplesMap,plane / 38.).rgb-.5;
  #ifdef FINISH_FLOOR
    float ao=texture2D(contactsMap,(worldPoint.xz-limits.xy)/limits.zw).r;
    diffuseColor.rgb *= 1.+.21*grain.b;
  #elif defined(FINISH_BRASS)
    diffuseColor.rgb *= 1.+grain.g*.19;
  #elif defined(FINISH_WOOD)
    diffuseColor.rgb *= 1.+grain.g*.22;
  #else
    diffuseColor.rgb *= 1.+grain.r*.3;
  #endif
`
const highlights = `
  #ifdef FINISH_FLOOR
    // Darken reflected light as well as diffuse light at points of contact.
    outgoingLight *= mix(.085,1.,ao);
  #elif defined(FINISH_BRASS)
    // Soft reflections of the house lights and a warm strip near the horizon.
    vec3 ray=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
    float elevation = ray.y-.18;
    float rim=exp2(-26.*elevation*elevation);
    float key=pow(max(0.,dot(ray,vec3(.36,.8,-.48))),6.);
    outgoingLight+=diffuseColor.rgb*(.11+.33*rim+.38*key+.12*max(0.,ray.y));
    #ifdef SUPPORT
      outgoingLight*=mix(.09,1.,smoothstep(0.,2.25,localPoint.y));
    #endif
  #elif defined(FINISH_VELVET)
    float nap=pow(1.-saturate(dot(normal,normalize(vViewPosition))),2.);
    outgoingLight+=nap*(diffuseColor.rgb*.65+vec3(.036,.019,.012));
  #elif defined(FINISH_LINEN)
    // Candle pool in local tabletop coordinates follows every instance.
    float d2=dot(localPoint.xz,localPoint.xz);
    float light=.68*exp2(-d2*.036)+.32*exp2(-d2*.006);
    outgoingLight+=light*(diffuseColor.rgb*.32+vec3(.36,.16,.041));
  #endif
`

export function createSurfaces(compact) {
  const { x, y, width, height } = a.bounds
  const { texture, contact } = contacts(compact ? 512 : 1024)
  const shared = {
    samplesMap: { value: samples() },
    contactsMap: { value: texture },
    limits: { value: new T.Vector4(x, y, width, height) },
  }
  const regions = [...zones, { id: null, color: '#FFFFFF' }]
  const index = new Map(regions.map(({ id }, i) => [id, i]))
  const palette = regions.map(({ color }) => {
    const { r, g, b } = new T.Color(color).convertLinearToSRGB()
    return new T.Vector4(r, g, b, 0)
  })
  const materials = new Map()
  function material(finish, support) {
    const key = support ? 'support' : finish
    if (materials.has(key)) return materials.get(key)
    const glowing = finish === true
    const m = glowing
      ? new T.MeshBasicMaterial({ toneMapped: false })
      : new T.MeshStandardMaterial(finishes[finish] || { roughness: 0.71 })
    const textured = !!finishes[finish]
    if (textured) m.defines['FINISH_' + finish.toUpperCase()] = 1
    if (support) m.defines.SUPPORT = 1
    m.onBeforeCompile = (shader) => {
      shader.uniforms.palette = { value: palette }
      const lighting = 'varying float focus; varying vec3 signature;\n'
      shader.vertexShader =
        lighting +
        `attribute float zoneIndex;
        uniform vec4 palette[${palette.length}];
      ` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        vec4 lighting=palette[int(zoneIndex)];
        signature=lighting.rgb;
        focus=lighting.a;
      `,
        )
      shader.fragmentShader =
        lighting + shader.fragmentShader.replace('#include <dithering_fragment>', focusShader)
      if (!textured) return
      Object.assign(shader.uniforms, shared)
      const coords = 'varying vec3 worldPoint; varying vec3 localPoint;\n'
      shader.vertexShader =
        coords +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        worldPoint=(instanceMatrix * vec4(position,1.)).xyz;
        localPoint=position;
      `,
        )
      shader.fragmentShader =
        coords +
        'uniform sampler2D samplesMap, contactsMap; uniform vec4 limits;\n' +
        shader.fragmentShader
          .replace('#include <color_fragment>', '#include <color_fragment>\n' + surfaceShader)
          .replace('#include <opaque_fragment>', highlights + '\n#include <opaque_fragment>')
    }
    materials.set(key, m)
    return m
  }
  function dispose() {
    shared.samplesMap.value.dispose()
    shared.contactsMap.value.dispose()
  }
  return {
    index,
    contact,
    material,
    dispose,
    adjust(id, value) {
      palette[index.get(id)].w = value
    },
  }
}
