import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const root = process.cwd()
const externalBaseUrl = process.env.QUENCH_BASE_URL
const server = externalBaseUrl ? null : spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4176', '--strictPort'], {
  cwd: root,
  stdio: 'ignore',
})
let browser

async function waitForServer(url) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {}
    await delay(250)
  }
  throw new Error('Vite preview server did not become ready.')
}

try {
  const baseUrl = externalBaseUrl || 'http://127.0.0.1:4176/Quench/'
  if (server) await waitForServer(baseUrl)
  browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  })

  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'allow' })
  await context.grantPermissions(['notifications'], { origin: new URL(baseUrl).origin })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()) })

  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.getByLabel('Your name').fill('Quench Test')
  await page.getByRole('button', { name: /Start my day/ }).click()
  await page.getByRole('heading', { name: /Hello, Quench/ }).waitFor()
  assert.equal(await page.title(), 'Quench | Hydration, made gentle')
  console.log('PASS desktop initial render')

  await page.locator('.quick-option').first().click()
  await page.locator('.recent-card').getByText('150 ml').waitFor()
  await page.locator('.sidebar .nav-item').filter({ hasText: 'Log water' }).click()
  await page.locator('#custom-amount').fill('300')
  await page.getByRole('button', { name: /Add to today/ }).click()
  const rows = page.locator('.full-entry-list .entry-row')
  assert.equal(await rows.count(), 2)
  await rows.nth(0).getByRole('button', { name: 'Edit' }).click()
  await rows.nth(0).locator('input').fill('200')
  await rows.nth(0).getByRole('button', { name: 'Save' }).click()
  await rows.nth(1).getByRole('button', { name: 'Remove' }).click()
  assert.equal(await rows.count(), 1)
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.sidebar .nav-item').filter({ hasText: 'Log water' }).click()
  await page.locator('.full-entry-list').getByText('200 ml').waitFor()
  console.log('PASS hydration add/edit/remove and localStorage persistence')

  await page.locator('.sidebar .nav-item').filter({ hasText: 'Settings' }).click()
  const goal = page.getByRole('spinbutton', { name: 'Daily water goal in milliliters' })
  await goal.fill('2500')
  await goal.press('Tab')
  await page.getByRole('button', { name: 'Save preferences' }).click()
  const quickAmount = page.getByRole('spinbutton', { name: 'Quick-add button 1 amount in milliliters' })
  await quickAmount.fill('180')
  await quickAmount.press('Tab')
  await page.locator('.sidebar .nav-item').filter({ hasText: 'Home' }).click()
  await page.locator('.quick-option').first().getByText('180').waitFor()
  console.log('PASS numeric goal and quick-add editing')

  await page.locator('.sidebar .nav-item').filter({ hasText: 'Reminders' }).click()
  await page.getByRole('button', { name: /Turn on reminders/ }).click()
  await page.getByText('Reminders on').waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('droplet-reminders')).enabled), true)
  const workerState = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    return { active: Boolean(registration.active), scope: registration.scope }
  })
  assert.equal(workerState.active, true)
  assert.match(workerState.scope, /\/Quench\/$/)
  const manifestCheck = await page.evaluate(async () => {
    const manifestUrl = document.querySelector('link[rel="manifest"]').href
    const response = await fetch(manifestUrl)
    const manifest = await response.json()
    const checks = await Promise.all(manifest.icons.filter((icon) => icon.type === 'image/png').map(async (icon) => {
      const iconUrl = new URL(icon.src, manifestUrl).href
      const imageResponse = await fetch(iconUrl)
      return { size: icon.sizes, ok: imageResponse.ok, type: imageResponse.headers.get('content-type') }
    }))
    return { ok: response.ok, manifestUrl, checks }
  })
  assert.equal(manifestCheck.ok, true)
  assert.deepEqual(manifestCheck.checks.map((item) => item.ok), [true, true])
  console.log('PASS PWA manifest and 192/512 PNG installation icons')
  const notificationCount = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    registration.active.postMessage({ type: 'SHOW_HYDRATION_REMINDER' })
    await new Promise((resolve) => setTimeout(resolve, 500))
    return (await registration.getNotifications()).length
  })
  assert.ok(notificationCount >= 1, 'service worker should display a hydration notification')
  console.log('PASS reminder toggle, notification permission and service-worker notification')

  await page.locator('.sidebar .nav-item').filter({ hasText: 'Home' }).click()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload({ waitUntil: 'networkidle' })
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: /Hello,/ }).waitFor({ timeout: 10000 })
  assert.equal(await page.locator('.recent-card').isVisible(), true)
  await context.setOffline(false)
  console.log('PASS service-worker offline reload')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: /Hello,/ }).waitFor()
  assert.equal(await page.locator('.mobile-nav').isVisible(), true)
  const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }))
  assert.ok(dimensions.content <= dimensions.viewport + 1, `mobile horizontal overflow: ${JSON.stringify(dimensions)}`)
  console.log('PASS mobile layout at 390px without horizontal overflow')

  await page.waitForFunction(() => Boolean(window.google?.accounts?.id), { timeout: 15000 })
  const googleButton = page.locator('iframe[src*="accounts.google.com/gsi/button"]')
  await googleButton.waitFor({ state: 'attached', timeout: 10000 })
  assert.ok(await googleButton.count() >= 1)
  console.log('PASS Google Identity Services script initialization and rendered sign-in button')

  const recoveryContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await recoveryContext.addInitScript(() => {
    localStorage.setItem('droplet-profile', '{invalid-json')
    localStorage.setItem('droplet-logs', '{invalid-json')
    localStorage.setItem('droplet-reminders', JSON.stringify({ enabled: 'yes', interval: 999 }))
  })
  const recoveryPage = await recoveryContext.newPage()
  await recoveryPage.goto(baseUrl, { waitUntil: 'domcontentloaded' })
  await recoveryPage.getByRole('heading', { name: /Make room/ }).waitFor()
  await recoveryPage.waitForTimeout(100)
  const recovered = await recoveryPage.evaluate(() => ({
    profile: JSON.parse(localStorage.getItem('droplet-profile')),
    logs: JSON.parse(localStorage.getItem('droplet-logs')),
    reminders: JSON.parse(localStorage.getItem('droplet-reminders')),
  }))
  assert.equal(recovered.profile.name, '')
  assert.deepEqual(recovered.logs, {})
  assert.equal(recovered.reminders.enabled, false)
  assert.equal(recovered.reminders.interval, 240)
  console.log('PASS malformed storage recovery and settings normalization')
  await recoveryContext.close()

  const dateContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const datePage = await dateContext.newPage()
  await datePage.clock.install({ time: new Date(2026, 11, 22, 23, 59, 50) })
  await datePage.addInitScript(() => {
    localStorage.setItem('droplet-profile', JSON.stringify({ name: 'Midnight Test', goal: 2000, age: 0, sex: '', weight: 0, activity: '' }))
  })
  await datePage.goto(baseUrl, { waitUntil: 'domcontentloaded' })
  await datePage.locator('.quick-option').first().click()
  const beforeMidnight = await datePage.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('droplet-logs'))))
  assert.equal(beforeMidnight.length, 1)
  await datePage.clock.fastForward(31_000)
  await datePage.waitForTimeout(100)
  const afterMidnight = await datePage.evaluate(() => ({ keys: Object.keys(JSON.parse(localStorage.getItem('droplet-logs'))), today: document.querySelector('.intake-number')?.textContent ?? '' }))
  assert.equal(afterMidnight.keys.length, 1)
  assert.equal(afterMidnight.today, '0 ml')
  console.log('PASS date rollover after midnight without losing previous-day log')
  await dateContext.close()

  const originAuthorizationErrors = pageErrors.filter((message) =>
    message.includes('origin is not allowed for the given client ID') || message.includes('server responded with a status of 403'),
  )
  if (new URL(baseUrl).origin === 'https://kellyfs0318-lab.github.io') {
    assert.deepEqual(originAuthorizationErrors, [], `Google OAuth rejected the production origin: ${originAuthorizationErrors.join(' | ')}`)
  } else if (!process.env.QUENCH_BASE_URL && originAuthorizationErrors.length > 0) {
    console.log('NOTE local preview OAuth origin differs from the configured production origin.')
  }
  const unexpectedErrors = pageErrors.filter((message) => !originAuthorizationErrors.includes(message))
  assert.deepEqual(unexpectedErrors, [], `unexpected browser console/runtime errors: ${unexpectedErrors.join(' | ')}`)
  console.log('PASS no browser runtime errors')
  await page.screenshot({ path: '/tmp/quench-m7-mobile.png', fullPage: true })
  console.log('Acceptance screenshot: /tmp/quench-m7-mobile.png')
} finally {
  if (browser) await browser.close()
  if (server) server.kill('SIGTERM')
}
