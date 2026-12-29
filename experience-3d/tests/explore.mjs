// Run with node tests/explore.mjs against the independent local preview.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { PerspectiveCamera, Vector3 } from 'three'
import { preset } from '../src/camera.js'
import { perspective, tableHeight, zones } from '../src/model.js'

const root = 'http://127.0.0.1:4280/'

// Aim real pointer events at the visible tabletop centres. The application
// still has to raycast its own scene and return only the correct zone.
async function targets(page) {
  const { width, height } = page.viewportSize()
  const { x, y, width: w, height: h } = await page.locator('#frame').boundingBox()
  const pose = preset(undefined, 'explore', { width, height, w, h })
  const camera = new PerspectiveCamera(pose.fov, width / height, 0.8, 10000)
  camera.position.set(pose.x, pose.y, pose.z)
  camera.rotation.set(-pose.pitch, pose.yaw, 0, 'YXZ')
  camera.updateMatrixWorld()
  return zones.map((zone) => {
    const { table } = perspective(zone)
    const p = new Vector3(table.x, zone.level + tableHeight, table.y).project(camera)
    return [zone, Math.round(x + (w + width * p.x) / 2), Math.round(y + (h - height * p.y) / 2)]
  })
}

async function gestures(page, touch) {
  const { width, height } = page.viewportSize()
  const x = width / 2
  const y = height / 2
  const adjusted = async () => {
    await page.waitForSelector('#scene[data-adjusted]')
    assert.equal(page.url(), root + '#explore')
    await page.click('#reset')
    await page.waitForSelector('#scene:not([data-adjusted])')
  }
  if (touch) {
    const session = await page.context().newCDPSession(page)
    const dispatch = (type, ...xs) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: xs.map((x, id) => ({ id, x, y })),
      })
    await dispatch('touchStart', x)
    await dispatch('touchMove', x + 80)
    await dispatch('touchEnd')
    await adjusted()
    await dispatch('touchStart', x - 30, x + 30)
    await dispatch('touchMove', x - 80, x + 80)
    await dispatch('touchEnd')
    await adjusted()
    await session.detach()
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 100, y + 25, { steps: 5 })
    await page.mouse.up()
    await adjusted()
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, -100)
    await adjusted()
  }
}

async function visit(browser, width, height, touch) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1,
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const req = route.request()
    if (req.url().startsWith(root) && req.method() === 'GET') return route.continue()
    errors.push(req.url())
    return route.abort()
  })
  const press = (id) => page.locator('#' + id)[touch ? 'tap' : 'click']()
  const ready = async (hash, animated = false) => {
    await page.waitForURL(root + hash)
    if (animated) await page.waitForSelector('#scene[data-moving=true]')
    await page.waitForSelector('#scene[data-moving=false]')
    // Wait for the scheduled render even when reduced motion skips the flight.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    assert.equal(await page.locator('#scene').getAttribute('data-moving'), 'false')
  }
  const mode = async (active) => {
    const tent = page.locator('#tent')
    assert.equal((await tent.innerText()).trim(), active ? 'Exit the Tent' : 'Enter the Tent')
    assert.equal(await tent.getAttribute('aria-pressed'), String(active))
    assert.ok(await tent.locator(active ? '[data-icon=drag] svg' : '[data-icon=cube] svg').isVisible())
    assert.equal(await page.locator('#panel').evaluate((p) => p.inert), active)
    assert.equal(await page.locator('#panel').isVisible(), !active)
    if (!active) return
    const bar = await page.locator('#toolbar').boundingBox()
    assert.ok(Math.abs(bar.x + bar.width / 2 - page.viewportSize().width / 2) < 1)
    const hints = page.locator('#hints')
    assert.ok(await hints.isVisible())
    const gesture = touch ? 'Pinch' : 'Scroll'
    assert.equal((await hints.innerText()).replace(/\s+/g, ''), 'Dragtorotate·' + gesture + 'tozoom')
  }
  await page.goto(root)
  await ready('')
  await mode(false)
  const overview = await page.locator('#frame').boundingBox()
  await press('tent')
  await ready('#explore', true)
  await mode(true)
  const frame = await page.locator('#frame').boundingBox()
  assert.ok(frame.width * frame.height > overview.width * overview.height)
  const expanded = () => !!document.fullscreenElement || document.body.classList.contains('expanded')
  assert.equal(await page.evaluate(expanded), false)
  await press('tent')
  await ready('', true)
  await mode(false)
  assert.deepEqual(await page.locator('#frame').boundingBox(), overview)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await press('tent')
  await ready('#explore')
  await mode(true)
  if (browser.browserType().name() === 'chromium') await gestures(page, touch)
  for (const [zone, x, y] of await targets(page)) {
    if (touch) await page.touchscreen.tap(x, y)
    else {
      await page.mouse.move(x, y)
      await page.waitForSelector('#tooltip:not([hidden])')
      assert.equal((await page.locator('#tooltip').textContent()).trim(), zone.name)
      await page.mouse.click(x, y)
    }
    const path = '#explore/' + zone.id
    await ready(path)
    assert.equal(await page.locator('#title').innerText(), zone.name)
    assert.ok(await page.locator('#card').isVisible())
    assert.equal(await page.locator('#card').evaluate((c) => c.getAnimations().length), 0)
    await press('choose')
    for (const view of ['table', 'guest']) {
      await press(view)
      await ready(path + '/' + view)
      assert.equal(await page.locator('#' + view).getAttribute('aria-pressed'), 'true')
      assert.equal(await page.locator('#choose').getAttribute('aria-pressed'), 'true')
    }
    await press(zone === zones[0] ? 'reset' : 'back')
    await ready('#explore')
    await mode(true)
  }
  await press('full')
  await page.waitForFunction(expanded)
  assert.equal(page.url(), root + '#explore')
  await press('full')
  await page.waitForFunction(() => !document.fullscreenElement && !document.body.classList.contains('expanded'))
  await ready('#explore')
  if (touch) {
    await page.setViewportSize({ width: height, height: width })
    await ready('#explore')
    await mode(true)
    const [, x, y] = (await targets(page)).at(-1)
    await page.touchscreen.tap(x, y)
  } else await page.keyboard.press('4')
  await ready('#explore/royal-balcony')
  assert.equal(await page.locator('#choose').getAttribute('aria-pressed'), 'true')
  await press('tent')
  await ready('')
  await mode(false)
  assert.equal(await page.locator('#zones .chosen').getAttribute('id'), 'royal-balcony')
  if (!touch) {
    await page.goBack()
    await ready('#explore/royal-balcony')
    await page.reload()
    await ready('#explore/royal-balcony')
    assert.equal(await page.locator('#choose').getAttribute('aria-pressed'), 'false')
    await page.keyboard.press('Escape')
    await ready('#explore')
    await page.keyboard.press('Escape')
    await ready('')
    await mode(false)
    await press('tent')
    await ready('#explore')
    await page.locator('#scene').evaluate((canvas) =>
      canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(),
    )
    await page.waitForSelector('#plan svg')
    assert.equal(await page.locator('#tent').isVisible(), false)
    await press('golden-circle')
    await press('choose')
    assert.equal(await page.locator('#choose').getAttribute('aria-pressed'), 'true')
  }
  assert.deepEqual(errors, [])
  await page.close()
  console.log(browser.browserType().name(), width, height, 'exploration passed')
}

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    if (engine === chromium) {
      await visit(browser, 1440, 900, false)
      await visit(browser, 820, 1180, true)
    } else await visit(browser, 393, 852, true)
  } finally {
    await browser.close()
  }
}
