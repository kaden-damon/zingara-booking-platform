import { zones, architecture, tables } from './model.js'

function draw(parent, tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  parent.append(node)
  return node
}

function drawZone(group, id) {
  const { bands, balcony, lowerTop, lowerBottom } = architecture
  const band = bands.find((b) => b.id === id)
  const floor = draw(group, 'g', { 'fill-opacity': 0.105, 'stroke-opacity': 0.82 })
  if (band) {
    draw(floor, 'path', { d: `${band.upper} ${band.lower}` })
  } else {
    const { top, bottom, innerLeft, right, inset } = balcony
    for (const [start, end] of [
      [top, bottom],
      [lowerTop, lowerBottom],
    ]) {
      draw(floor, 'rect', {
        x: innerLeft,
        y: start + inset,
        rx: 6,
        width: right - inset - innerLeft,
        height: end - start - 2 * inset,
      })
    }
  }

  const furniture = draw(group, 'g', { 'fill-opacity': 0.68, 'stroke-width': 1.5 })
  for (const t of tables.filter((t) => t.zone === id)) {
    const { x, y, w, h, rotation } = t
    if (t.type === 'booth') {
      const { cx, cy } = architecture
      draw(furniture, 'line', {
        x1: cx + band.inner,
        x2: cx + band.outer,
        y1: cy,
        y2: cy,
        transform: `rotate(${rotation - 96} ${cx} ${cy})`,
        'stroke-opacity': 0.5,
      })
    }
    const transform = `translate(${x} ${y}) rotate(${rotation})`
    if (t.type === 'round') {
      draw(furniture, 'ellipse', { rx: w / 2, ry: h / 2, transform })
    } else {
      draw(furniture, 'rect', {
        x: -w / 2,
        y: -h / 2,
        width: w,
        height: h,
        rx: t.type === 'booth' ? 7 : 4,
        transform,
      })
    }
    // These are absolute Floor Studio socket centres, already rotated.
    for (const chair of t.chairs) draw(furniture, 'circle', { cx: chair.x, cy: chair.y, r: 4 })
  }
}

export function createPlan(container, selectZone) {
  const { bounds, floor, perimeter, stageRunway, cx, cy, stageRadius } = architecture
  const svg = draw(container, 'svg', {
    viewBox: `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`,
    width: '100%',
    height: '100%',
    role: 'img',
    'aria-label':
      'Zingara floor plan. Golden Circle surrounds the central stage, followed by Middle Ring and Private Booths. Royal Balcony overlooks the stage from both sides of the entrance on the right.',
  })
  draw(svg, 'path', { d: floor, fill: '#151516' })
  draw(svg, 'path', { d: perimeter, fill: 'none', stroke: '#636364', 'stroke-width': 2 })

  // The adjoining zone list provides the same four choices for keyboard users.
  const groups = zones.map(({ id, color }) => {
    const group = draw(svg, 'g', {
      'data-zone': id,
      cursor: 'pointer',
      fill: color,
      stroke: color,
      'stroke-width': 2,
    })
    drawZone(group, id)
    group.addEventListener('click', () => selectZone(id))
    group.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') highlight(id)
    })
    group.addEventListener('pointerleave', () => highlight(selected))
    return { id, group }
  })

  const gold = '#FFD437'
  draw(svg, 'path', { d: stageRunway, stroke: gold, 'stroke-width': 2, fill: '#262624' })
  draw(svg, 'circle', { cx, cy, r: stageRadius, stroke: gold, 'stroke-width': 2, fill: '#373226' })
  draw(svg, 'text', {
    x: cx,
    y: cy,
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    fill: gold,
    'font-weight': 800,
    'font-size': 35,
    'letter-spacing': 1,
  }).textContent = 'STAGE'

  let selected
  function highlight(active) {
    for (const { id, group } of groups) {
      group.classList.toggle('muted', !!active && active !== id)
      group.setAttribute('stroke-width', active === id ? 4 : 2)
    }
  }
  return (id) => {
    selected = id
    highlight(id)
  }
}
