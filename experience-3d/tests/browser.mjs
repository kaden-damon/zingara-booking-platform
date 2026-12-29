import { chromium, webkit } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { zones } from '../src/model.js'
import { previewOffer, priceLabel } from '../src/tickets.js'

const url = 'http://127.0.0.1:4280/'
const output = '../local-evidence/phase-3d-02/exploration/browser-checks/'
await mkdir(output, { recursive: true })
const results = []
const faults = []
const measure = async (page) =>
  page.evaluate(() => {
    const frames = window.frames3d
    const intervals = frames
      .slice(1)
      .map((v, i) => v.t - frames[i].t)
      .sort((a, b) => a - b)
    const pct = (p) => Math.round(intervals[Math.floor(intervals.length * p)] * 10) / 10
    return { frames: frames.length, medianMs: pct(0.5), p95Ms: pct(0.95), drawCalls: frames.at(-1)?.calls }
  })
async function ready(page) {
  await page.locator('#scene[data-moving=false]').waitFor({ timeout: 8000 })
  await page.evaluate(() => document.fonts.ready)
}
async function shot(page, name) {
  await page.waitForTimeout(120)
  await page.screenshot({ path: output + name + '.png', scale: 'css' })
}
async function assertOffer(page, id) {
  const offer = previewOffer(id)
  const compact = (text) => text.replace(/\s/g, '')
  assert.equal(compact(await page.locator('#price').innerText()), compact(priceLabel(offer)))
  assert.equal(await page.locator('#availability').innerText(), String(offer.available))
  assert.match(await page.locator('#note').textContent(), /demo/i)
}
async function assertChoice(page, selected) {
  assert.equal(await page.locator('#choose').getAttribute('aria-pressed'), String(selected))
  assert.deepEqual(
    await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]),
    [0, 0, ''],
  )
}
const flipping = (page) =>
  page.locator('#card').evaluate((card) => card.getAnimations().some((a) => a.playState === 'running'))
async function layout(page) {
  const problems = await page.evaluate(() => {
    const bad = []
    const heading = document.querySelector('h1 span')
    const label = document.body.classList.contains('flat') ? 'Floor plan' : 'Enter the Tent'
    const toggle = document.querySelector('#tent')
    if (heading.textContent !== label || (label === 'Floor plan'
      ? toggle
      : !toggle?.querySelector('[data-icon="cube"] svg') || toggle.disabled))
      bad.push('viewer heading')
    if (
      document.documentElement.scrollWidth > innerWidth ||
      document.documentElement.scrollHeight > innerHeight
    )
      bad.push('overflow')
    if (!document.getElementById('detail').hidden) {
      const panel = document.getElementById('panel').getBoundingClientRect()
      const back = document.getElementById('back')
      if (back.offsetWidth) {
        const style = getComputedStyle(back)
        const icon = back.querySelector('svg').getBoundingClientRect()
        const button = back.getBoundingClientRect()
        const text = document.createRange()
        text.selectNodeContents(back.lastChild)
        const label = text.getBoundingClientRect()
        const left = icon.left - button.left
        const right = button.right - (style.fontSize === '0px' ? icon.right : label.right)
        if (
          left < 7.9 ||
          Math.abs(left - right) > 0.5 ||
          (label.width && (text.getClientRects().length !== 1 || Math.abs(label.left - icon.right - 6) > 0.5))
        )
          bad.push('All zones spacing')
      }
      for (const face of document.querySelectorAll('#card .face')) {
        const style = getComputedStyle(face)
        if (
          style.borderTopWidth !== '1px' ||
          style.borderRadius !== '16px' ||
          getComputedStyle(face, '::before').content !== 'none'
        )
          bad.push('card frame')
      }
      for (const id of ['card', 'title', 'description', 'price', 'availability', 'note', 'choose']) {
        const field = document.getElementById(id)
        const r = field.getBoundingClientRect()
        if (
          !r.width ||
          !r.height ||
          r.left < Math.max(0, panel.left) - 1 ||
          r.right > Math.min(innerWidth, panel.right) + 1 ||
          r.top < Math.max(0, panel.top) - 1 ||
          r.bottom > Math.min(innerHeight, panel.bottom) + 1 ||
          (field.clientWidth && field.scrollWidth > field.clientWidth + 1)
        )
          bad.push('clipped ' + id)
      }
    }
    const buttons = Array.from(document.querySelectorAll('main button')).filter((b) => b.offsetWidth > 0)
    for (const b of buttons) {
      const r = b.getBoundingClientRect()
      if (
        r.x < -0.1 ||
        r.right > innerWidth + 0.1 ||
        r.y < -0.1 ||
        r.bottom > innerHeight + 0.1 ||
        !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      )
        bad.push(b.id)
    }
    return bad
  })
  assert.deepEqual(problems, [], JSON.stringify([page.viewportSize(), page.url(), problems]))
}

async function visit(browser, name, width, height, touch, flat = false) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: touch ? 2 : 1,
    isMobile: touch,
    hasTouch: touch,
    colorScheme: touch ? 'light' : 'dark',
    reducedMotion: 'no-preference',
  })
  page.setDefaultTimeout(6500)
  await page.route('**/*', (route) => {
    if (!route.request().url().startsWith(url) || route.request().method() !== 'GET') {
      faults.push(route.request().url())
      return route.abort()
    }
    return route.continue()
  })
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) faults.push(m.text().slice(0, 300))
  })
  // Browser-side probe, never part of the viewer. Count actual WebGL frames,
  // including instanced draw calls, without forcing a continuous render loop.
  await page.addInitScript((flat) => {
    window.frames3d = []
    if (flat) {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (key, ...args) {
        return key === 'webgl2' ? null : original.call(this, key, ...args)
      }
      return
    }
    let frame
    for (const key of ['drawElementsInstanced', 'drawElements', 'drawArrays', 'drawArraysInstanced']) {
      const draw = WebGL2RenderingContext.prototype[key]
      WebGL2RenderingContext.prototype[key] = function (...args) {
        const t = document.timeline.currentTime
        if (!frame || frame.t !== t) {
          frame = { t, calls: 0 }
          window.frames3d.push(frame)
        }
        frame.calls++
        return draw.apply(this, args)
      }
    }
  }, flat)
  await page.goto(url)
  assert.equal(await page.title(), 'Enter the Tent · Zingara')
  assert.equal(await page.locator('.brand img').getAttribute('src'), './zingara.svg')
  for (const rel of ['icon', 'apple-touch-icon']) {
    const link = page.locator(`link[rel="${rel}"]`)
    assert.equal(await link.getAttribute('href'), './MarkBlack.png')
    assert.equal(await link.evaluate(async (element) => {
      const image = new Image()
      image.src = element.href
      await image.decode()
      return image.naturalWidth === 228 && image.naturalHeight === 228
    }), true)
  }
  const click = (id) => page.locator('#' + id)[touch ? 'tap' : 'click']()
  if (flat) {
    await page.locator('#plan svg').waitFor()
    await layout(page)
    await shot(page, name)
    assert.equal(await page.locator('#plan [data-zone]').count(), 4)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('#plan [data-zone="royal-balcony"] rect').first().click()
    assert.equal(await page.locator('#title').textContent(), 'Royal Balcony')
    assert.equal(await page.locator('#views').isVisible(), false)
    await assertOffer(page, 'royal-balcony')
    await assertChoice(page, false)
    await click('choose')
    await assertChoice(page, true)
    await layout(page)
    await shot(page, name + '-card')
    await page.click('#back')
    await page.close()
    console.log(name, 'passed')
    return
  }
  await ready(page)
  await layout(page)
  await shot(page, name)
  await page.evaluate(() => (window.frames3d = []))
  await page.locator('#middle-ring')[touch ? 'tap' : 'click']()
  await page.locator('#scene[data-moving=true]').waitFor()
  assert.equal(await flipping(page), true, 'Card flip during camera flight')
  await ready(page)
  const metric = await measure(page)
  console.log(name, metric)
  assert.ok(metric.frames > 2)
  await page.waitForTimeout(250)
  const idle = await page.evaluate(() => window.frames3d.length)
  await page.waitForTimeout(250)
  assert.equal(await page.evaluate(() => window.frames3d.length), idle)
  assert.equal(await flipping(page), false)
  await assertOffer(page, 'middle-ring')
  await assertChoice(page, false)
  await layout(page)
  await shot(page, name + '-zone')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const count = () => page.evaluate(() => window.frames3d.length)
  async function assertChanged(action) {
    const before = await count()
    await action()
    await page.waitForFunction((n) => window.frames3d.length > n, before)
  }
  await click('table')
  await ready(page)
  assert.equal(await page.locator('#table').getAttribute('aria-pressed'), 'true')
  await shot(page, name + '-table')
  await click('guest')
  await ready(page)
  await shot(page, name + '-guest')
  await click('reset')
  await ready(page)
  for (const zone of zones) {
    await click(zone.id)
    assert.equal(await flipping(page), false, 'Reduced motion must skip the card flip')
    await layout(page)
    assert.equal(await page.locator('#title').textContent(), zone.name)
    await assertOffer(page, zone.id)
    await assertChoice(page, false)
    await click('choose')
    await assertChoice(page, true)
    await click('back')
    assert.deepEqual(
      await page.locator('#zones .chosen').evaluateAll((buttons) => buttons.map((b) => b.id)),
      [zone.id],
    )
    await click(zone.id)
    await assertChoice(page, true)
    for (const mode of ['table', 'guest', 'zone']) {
      await click(mode)
      assert.equal(page.url(), url + '#' + zone.id + (mode === 'zone' ? '' : '/' + mode))
      assert.equal(await page.locator('#' + mode).getAttribute('aria-pressed'), 'true')
      await assertChoice(page, true)
      assert.equal(await page.locator('#scene').getAttribute('data-moving'), 'false')
      if (name === 'desktop' || (zone.id === 'royal-balcony' && mode === 'guest'))
        await shot(page, name + '-' + zone.id + '-' + mode)
    }
    await click('back')
    assert.equal(page.url(), url)
  }
  await click(zones.at(-1).id)
  await click('choose')
  await assertChoice(page, false)
  await click('back')
  assert.equal(await page.locator('#zones .chosen').count(), 0)
  await click('full')
  await page.waitForFunction(
    () => !!document.fullscreenElement || document.body.classList.contains('expanded'),
  )
  const fullscreen = await page.evaluate(() => (document.fullscreenElement ? 'native' : 'expanded'))
  await layout(page)
  await click('full')
  await page.waitForFunction(
    () => !document.fullscreenElement && !document.body.classList.contains('expanded'),
  )
  await layout(page)
  await click('help')
  assert.ok(await page.locator('dialog').isVisible())
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('dialog').isVisible(), false)
  await assertChanged(() => click('in'))
  await assertChanged(() => click('out'))
  await assertChanged(() => click('rotateRight'))
  await assertChanged(() => click('rotateLeft'))
  await click('reset')
  if (name === 'desktop') {
    // Hit physical tables in the actual rendered model. Each resolves to a zone.
    for (const [id, x, y] of [
      ['golden-circle', 710, 289],
      ['middle-ring', 946, 236],
      ['royal-booths', 1007, 200],
      ['royal-balcony', 1254, 326],
    ]) {
      await assertChanged(() => page.hover('#' + id))
      await shot(page, 'hover-' + id)
      await page.mouse.move(x, y)
      await page.waitForFunction(
        (label) =>
          !document.getElementById('tooltip').hidden &&
          document.getElementById('tooltip').textContent === label,
        zones.find((z) => z.id === id).name,
      )
      await shot(page, 'direct-' + id)
      await page.mouse.click(x, y)
      await page.waitForTimeout(100)
      assert.equal(page.url(), url + '#' + id)
      await click('reset')
      await ready(page)
    }
    await page.mouse.click(808, 380)
    await page.waitForTimeout(110)
    assert.equal(page.url(), url)
    await page.mouse.move(900, 390)
    await page.mouse.down()
    await assertChanged(() => page.mouse.move(1090, 411, { steps: 8 }))
    await page.mouse.up()
    assert.equal(page.url(), url)
    await assertChanged(() => page.mouse.wheel(0, 80))
    await assertChanged(() => page.keyboard.press('ArrowRight'))
    await page.keyboard.press('Home')
    await page.locator('#golden-circle').focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'back')
    await click('prev')
    assert.equal(page.url(), url + '#royal-balcony')
    await click('next')
    await click('choose')
    await click('guest')
    await page.goBack()
    await page.waitForFunction(
      () => document.querySelector('#zone').getAttribute('aria-pressed') === 'true',
    )
    await page.goForward()
    await assertChoice(page, true)
    await page.reload()
    await ready(page)
    assert.equal(await page.locator('#guest').getAttribute('aria-pressed'), 'true')
    await assertChoice(page, false)
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'golden-circle')
  }
  if (touch) {
    if (browser.browserType().name() === 'chromium') {
      const session = await page.context().newCDPSession(page)
      const dispatch = (type, ...xs) =>
        session.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: xs.map((x, id) => ({ x, y: Math.round(height * 0.38), id })),
        })
      const x = Math.floor(width / 2)
      await dispatch('touchStart', x)
      await assertChanged(() => dispatch('touchMove', x + 65))
      await dispatch('touchEnd')
      await dispatch('touchStart', x - 30, x + 30)
      await assertChanged(() => dispatch('touchMove', x - 85, x + 85))
      await dispatch('touchEnd')
      assert.equal(page.url(), url)
      await click('reset')
    }
    await page.setViewportSize({ width: height, height: width })
    await page.waitForTimeout(150)
    await layout(page)
    await shot(page, name + '-landscape')
    await click('royal-booths')
    await click('guest')
    await layout(page)
    await shot(page, name + '-landscape-guest')
  }
  const gl = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2')
    return [gl.drawingBufferWidth, gl.drawingBufferHeight, gl.getError()]
  })
  assert.equal(gl[2], 0)
  const row = { name, width, height, engine: browser.version(), fullscreen, ...metric, idleDraws: 0 }
  console.log(row)
  results.push(row)
  if (name === 'desktop') {
    for (const [width, height] of [
      [1366, 768],
      [1024, 768],
      [1024, 1366],
      [768, 1024],
      [375, 667],
      [320, 568],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height })
      await layout(page)
      await click('royal-balcony')
      await layout(page)
      await click('guest')
      if (width === 568) await shot(page, 'small-landscape')
      await click('back')
    }
    await page.evaluate(() =>
      document
        .querySelector('canvas')
        .getContext('webgl2')
        .getExtension('WEBGL_lose_context')
        .loseContext(),
    )
    await page.waitForSelector('#plan svg')
    await page.click('#golden-circle')
    await page.waitForSelector('#detail')
    await assertOffer(page, 'golden-circle')
    await click('choose')
    await assertChoice(page, true)
  }
  await page.close()
}

const chrome = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking'],
})
try {
  await visit(chrome, 'desktop', 1440, 900, false)
  await visit(chrome, 'tablet', 820, 1180, true)
  await visit(chrome, 'phone', 390, 844, true)
  await visit(chrome, 'fallback', 1280, 800, false, true)
  await visit(chrome, 'phone-fallback', 390, 844, true, true)
  assert.deepEqual(faults, [])
} finally {
  await chrome.close()
  if (faults.length) console.log(faults)
}
const safari = await webkit.launch({ headless: true })
try {
  await visit(safari, 'webkit', 393, 852, true)
  assert.deepEqual(faults, [])
} finally {
  await safari.close()
  if (faults.length) console.log(faults)
}
await writeFile(output + 'results.json', JSON.stringify(results, null, 2) + '\n')
