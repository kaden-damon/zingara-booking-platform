import { zones, getZone, views } from './model.js'
import { tickets } from './tickets.js'
import { createPlan } from './plan.js'

const $ = (id) => document.getElementById(id)
const icons = {
  cube: 'M12 2 3 7v10l9 5 9-5V7z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4.7 2.5Q12 12.5 12 14 M12 17h.02',
  expand: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
  shrink: 'M9 3v6H3 M21 9h-6V3 M15 21v-6h6 M3 15h6v6',
  back: 'M20 12H4m7-7-7 7 7 7',
  prev: 'm15 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  close: 'M6 6l12 12M6 18 18 6',
  reset: 'M3 4v6h6 M3 10a9 9 0 1 1 .7 6',
  left: 'M5 8C0 12 4 17 12 17c13 0 13-11 0-11H9m3-3L9 6l3 3',
  right: 'M19 8c5 4 1 9-7 9C-1 17-1 6 12 6h3m-3-3 3 3-3 3',
  drag: 'M8 8V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7c0 8-9 9-13 4l-5-7q0-3 3-2l3 3V8',
  mouse: 'M5 9a7 7 0 0 1 14 0v6a7 7 0 1 1-14 0z M12 6v4',
  zone: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5',
  table: 'M2 10h20L19 5H5z M5 10v9m14-9v9M5 14h14',
  guest: 'M2 12Q12-4 22 12 12 28 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  check: 'M4 12l5 5L20 6',
}
const icon = (key) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[key] + '"/></svg>'
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon)

let viewer, plan, zone, view, chosen, flip, toolbarMotion, browseMotion
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const canvas = $('scene')
const sceneLabel = canvas.getAttribute('aria-label')
const tent = $('tent')
const panel = $('panel')
const hosted = !!tickets.finish
if (hosted) {
  chosen = tickets.selected
  $('returnSeats').onclick = () => tickets.finish()
  $('intro').textContent = tickets.label
  $('choose').removeAttribute('aria-pressed')
}
let exploring = false
let keyboard = false
addEventListener('pointerdown', () => { keyboard = false }, true)
const names = { zone: 'Zone view', table: 'Table view', guest: 'Guest view' }
for (const item of zones) {
  const button = document.createElement('button')
  button.id = item.id
  button.style.setProperty('--tone', item.color)
  button.innerHTML =
    '<span class="dot"></span><span>' +
    item.name +
    '<small>' +
    item.subtitle +
    '</small></span>' +
    icon('next')
  button.onclick = () => navigate(item.id)
  const highlight = (id) => {
    viewer?.highlight(id)
    plan?.(id)
  }
  button.onpointerenter = (e) => {
    if (e.pointerType !== 'touch') highlight(item.id)
  }
  button.onpointerleave = () => {
    if (!zone) highlight()
  }
  button.onfocus = () => {
    if (button.matches(':focus-visible')) highlight(item.id)
  }
  button.onblur = () => {
    if (!zone) highlight()
  }
  $('zones').append(button)
}
for (const key of views) {
  const button = document.createElement('button')
  button.id = key
  button.setAttribute('aria-label', names[key])
  button.title = names[key]
  button.innerHTML = icon(key) + names[key].split(' ')[0]
  button.onclick = () => navigate(zone.id, key)
  $('views').append(button)
}

// Selection is a single ephemeral zone id. Browsing perspectives never claims tickets.
function showChoice() {
  if (hosted) {
    const { allowed, reason } = tickets.offer(zone.id)
    $('choose').disabled = !allowed
    $('choose').lastElementChild.textContent = allowed ? 'Select and continue' : reason || 'Unavailable'
    $('choose').title = allowed ? 'Continue with ' + zone.name : 'Back to seats to change your group or show'
    return
  }
  const active = chosen === zone.id
  $('choose').setAttribute('aria-pressed', active)
  $('choose').lastElementChild.textContent = active ? 'Zone selected' : 'Select seating zone'
  $('choose').title = active ? 'Clear selection' : 'Select ' + zone.name
  for (const item of zones) {
    const button = $(item.id)
    const selected = chosen === item.id
    button.classList.toggle('chosen', selected)
    button.firstElementChild.innerHTML = selected ? icon('check') : ''
    button.setAttribute('aria-label', item.name + ', ' + item.subtitle + (selected ? ', selected' : ''))
  }
}
$('choose').onclick = () => {
  if (hosted) return tickets.finish(zone.id)
  chosen = chosen === zone.id ? undefined : zone.id
  showChoice()
  $('status').textContent = chosen
    ? zone.name + ' selected for this preview. No reservation made.'
    : 'Selection cleared.'
}
reduced.addEventListener('change', (event) => {
  if (!event.matches) return
  flip?.cancel()
  toolbarMotion?.cancel()
  browseMotion?.cancel()
})
function reveal() {
  flip?.cancel()
  if (reduced.matches) return
  const card = $('card')
  card.classList.add('turning')
  flip = card.animate(
    [
      { transform: 'rotateY(-180deg) scale(.95)' },
      { transform: 'rotateY(-180deg) scale(.97)', offset: 0.18, easing: 'cubic-bezier(.46,0,.18,1)' },
      { transform: 'rotateY(0deg) scale(1)' },
    ],
    { duration: 1120 },
  )
  flip.oncancel = flip.onfinish = (e) => {
    if (e.target === flip) card.classList.remove('turning')
  }
}

// Exploration is a separate path within the viewer. The card, ticket choice
// and perspective controls are shared with the standard seating journey.
function render() {
  const path = location.hash.slice(1).split('/')
  const requested = path[0] === 'explore'
  if (requested) path.shift()
  const [id, mode] = path
  const wasExploring = exploring
  exploring = requested && !plan
  const last = zone
  zone = getZone(id)
  view = zone && !plan && views.includes(mode) ? mode : 'zone'
  const immersive = exploring && !zone
  const exitCard = wasExploring && !exploring && last && !zone
  const slide = panel.inert !== immersive || exitCard
  const toolbar = $('toolbar')
  const start = slide && viewer && !reduced.matches && toolbar.getBoundingClientRect()
  if (wasExploring !== exploring) {
    const key = exploring ? 'drag' : 'cube'
    tent.firstElementChild.dataset.icon = key
    tent.firstElementChild.innerHTML = icon(key)
    tent.lastElementChild.textContent = exploring ? 'Exit the Tent' : 'Enter the Tent'
    tent.setAttribute('aria-pressed', exploring)
    canvas.setAttribute('aria-label', exploring
      ? 'Explore the tent. Use arrows to rotate, plus or minus to zoom and keys 1 to 4 for seating zones.'
      : sceneLabel)
  }
  document.body.classList.toggle('exploring', exploring)
  document.body.classList.toggle('selected', !!zone)
  panel.inert = immersive
  // Keep the outgoing content in place during its slide, out of the tab order.
  if (!immersive) {
    $('browse').hidden = !!zone
    $('detail').hidden = !zone
  }
  if (zone) {
    $('detail').style.setProperty('--tone', zone.color)
    $('title').textContent = zone.name
    $('description').textContent = zone.description
    const offer = tickets.offer(zone.id)
    $('price').textContent = offer.price
    $('availability').textContent = offer.availability
    $('note').textContent = tickets.label
    showChoice()
    if (last !== zone) reveal()
    for (const key of views) $(key).setAttribute('aria-pressed', key === view)
    if (!last && keyboard) $('back').focus({ preventScroll: true })
  } else if (last || wasExploring !== exploring) {
    flip?.cancel()
    if (last && keyboard) {
      const focus = exploring || wasExploring ? tent : $(last.id)
      focus.focus({ preventScroll: true })
    }
  }
  // Move once between the two layouts, including the portrait card's grid row.
  toolbarMotion?.cancel()
  browseMotion?.cancel()
  if (start) {
    if (exitCard) browseMotion = $('browse').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360 })
    const end = toolbar.getBoundingClientRect()
    toolbarMotion = toolbar.animate(
      [{ translate: (start.x - end.x) + 'px ' + (start.y - end.y) + 'px' }, { translate: '0 0' }],
      { duration: 540, easing: 'cubic-bezier(.22,.72,.18,1)' },
    )
  }
  $('status').textContent = zone
    ? zone.name + (plan ? '' : ', ' + names[view])
    : immersive ? 'Exploring the tent. Select a zone to see its details.' : 'All seating zones'
  viewer?.move(zone, view, immersive)
  plan?.(zone?.id)
}

function navigate(id, mode = 'zone', explore = exploring) {
  if (document.body.classList.contains('expanded')) expandInline(false)
  const parts = explore ? ['explore'] : []
  if (id) parts.push(id)
  if (id && mode !== 'zone') parts.push(mode)
  const hash = parts.length ? '#' + parts.join('/') : ''
  if (location.hash !== hash) {
    if (hosted) history.replaceState(null, '', location.pathname + hash)
    else history.pushState(null, '', location.pathname + hash)
  }
  render()
}
function step(offset) {
  navigate(zones[(zones.indexOf(zone) + offset + zones.length) % zones.length].id)
}
tent.onclick = () => navigate(undefined, 'zone', !exploring)
$('prev').onclick = () => step(-1)
$('next').onclick = () => step(1)
$('back').onclick = $('reset').onclick = () => navigate()
addEventListener('hashchange', render)

$('help').onclick = () => $('instructions').showModal()
$('close').onclick = () => $('instructions').close()
const full = $('full')
function showFullControl(active) {
  const entry = document.fullscreenEnabled ? 'Enter full screen' : 'Expand scene'
  const exit = document.fullscreenElement ? 'Exit full screen' : 'Restore controls'
  full.setAttribute('aria-label', (full.title = active ? exit : entry))
  full.innerHTML = icon(active ? 'shrink' : 'expand')
}
function expandInline(active) {
  document.body.classList.toggle('expanded', active)
  showFullControl(active)
  $('status').textContent = active
    ? 'Expanded scene. Use Restore controls or Escape to return.'
    : 'Controls restored.'
}
full.onclick = async () => {
  if (document.body.classList.contains('expanded')) return expandInline(false)
  if (document.fullscreenElement) return document.exitFullscreen()
  if (!document.fullscreenEnabled) return expandInline(true)
  try {
    await document.documentElement.requestFullscreen()
  } catch {
    // Embedded browsers may expose the API while denying the request.
    expandInline(true)
  }
}
showFullControl(false)
document.addEventListener('fullscreenchange', () => showFullControl(!!document.fullscreenElement))
const touch = matchMedia('(any-pointer: coarse)')
function showGesture() {
  document.querySelector('#hints b').textContent = touch.matches ? 'Pinch' : 'Scroll'
  document.querySelector('#hints [data-icon="mouse"]').hidden = touch.matches
}
touch.addEventListener('change', showGesture)
showGesture()
const keys = {
  ArrowLeft: [-0.14],
  ArrowRight: [0.14],
  ArrowUp: [0, 0.09],
  ArrowDown: [0, -0.09],
  '+': [0, 0, 0.82],
  '=': [0, 0, 0.82],
  '-': [0, 0, 1.22],
}
for (const [id, key] of Object.entries({
  rotateLeft: 'ArrowLeft',
  rotateRight: 'ArrowRight',
  in: '+',
  out: '-',
}))
  $(id).onclick = () => viewer?.change(...keys[key])
addEventListener('keydown', (e) => {
  keyboard = true
  if (e.altKey || e.metaKey || e.ctrlKey || $('instructions').open) return
  if (e.key === 'Escape' && document.body.classList.contains('expanded')) return expandInline(false)
  if (e.key === 'Escape' && !document.fullscreenElement) {
    if (zone) navigate()
    else if (exploring) tent.click()
    else if (hosted) tickets.finish()
  } else if (e.key === 'Home') navigate()
  else if (viewer && /^[1-4]$/.test(e.key)) navigate(zones[Number(e.key) - 1].id)
  else if (viewer && keys[e.key]) {
    e.preventDefault()
    viewer.change(...keys[e.key])
  }
})

function onHover(id, x, y) {
  const tip = $('tooltip')
  tip.hidden = !id
  if (!id) return
  const item = getZone(id)
  tip.lastElementChild.textContent = item.name
  tip.style.setProperty('--tone', item.color)
  tip.style.left = Math.min(innerWidth - tip.offsetWidth - 10, x + 16) + 'px'
  tip.style.top = Math.max(8, y - 44) + 'px'
}
function fallback() {
  if (plan) return
  if (document.body.classList.contains('expanded')) expandInline(false)
  viewer?.dispose()
  viewer = null
  onHover()
  document.body.classList.add('flat')
  document.querySelector('h1').innerHTML = '<i>' + icon('zone') + '</i><span>Floor plan</span>'
  if (location.hash.startsWith('#explore')) {
    const id = location.hash.split('/')[1]
    history.replaceState(null, '', location.pathname + (getZone(id) ? '#' + id : ''))
  }
  $('intro').textContent = '3D unavailable. Explore the floor plan.'
  for (const id of ['scene', 'toolbar', 'hints', 'views', 'tips', 'loading']) $(id).hidden = true
  $('plan').hidden = false
  plan = createPlan($('plan'), navigate)
  render()
}
if (hosted) {
  if (chosen && getZone(chosen)) {
    $(chosen).classList.add('chosen')
    $(chosen).firstElementChild.innerHTML = icon('check')
    $(chosen).setAttribute('aria-label', getZone(chosen).name + ', selected')
  }
  tickets.presented()
}
render()
try {
  if (!canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' }))
    fallback()
  else {
    const { createViewer } = await import('./viewer.js')
    viewer = createViewer({
      canvas,
      frame: $('frame'),
      select: navigate,
      onHover,
      onLoss: fallback,
      reduced,
    })
    tent.disabled = false
    render()
    $('loading').hidden = true
  }
} catch (error) {
  console.warn('Unable to render 3D', error)
  fallback()
}
