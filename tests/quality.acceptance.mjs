import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import axe from 'axe-core'

const externalBaseUrl = process.env.QUENCH_BASE_URL
const baseUrl = externalBaseUrl || 'http://127.0.0.1:4181/Quench/'
const server = externalBaseUrl ? null : spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4181', '--strictPort'], {
  cwd: process.cwd(),
  stdio: 'ignore',
})
let browser

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      if ((await fetch(baseUrl)).ok) return
    } catch {}
    await delay(250)
  }
  throw new Error('Quench preview server did not become ready.')
}

try {
  if (server) await waitForServer()
  browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.addInitScript(() => {
    localStorage.setItem('droplet-profile', JSON.stringify({ name: 'M8 Quality', goal: 2000, age: 0, sex: '', weight: 0, activity: '' }))
    localStorage.setItem('droplet-google-account', JSON.stringify({ name: 'M8 Quality', email: 'm8-quality@example.invalid' }))
  })
  const page = await context.newPage()
  const runtimeErrors = []
  page.on('pageerror', (error) => runtimeErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('origin is not allowed for the given client ID') && !message.text().includes('status of 403')) {
      runtimeErrors.push(message.text())
    }
  })
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: /Hello,/ }).waitFor()
  await page.addScriptTag({ content: axe.source })

  const screens = ['Home', 'Log water', 'Reminders', 'History', 'Settings']
  const accessibilityResults = []
  for (const screen of screens) {
    await page.locator('.sidebar .nav-item').filter({ hasText: screen }).first().click()
    const result = await page.evaluate(async () => {
      const audit = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
      return audit.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        targets: violation.nodes.map((node) => node.target),
      }))
    })
    accessibilityResults.push({ screen, violations: result })
  }
  assert.deepEqual(accessibilityResults.filter((item) => item.violations.length), [], JSON.stringify(accessibilityResults))
  console.log('PASS axe-core WCAG 2.1 A/AA audit on all five application screens')

  const desktopNavigation = await page.locator('.sidebar .navigation > .nav-item > span:nth-child(2)').allTextContents()
  assert.deepEqual(desktopNavigation.map((label) => label.trim()),
    ['Home', 'Log water', 'Reminders', 'History', 'Settings'])
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileNavigation = await page.locator('.mobile-nav .navigation > .nav-item > span:nth-child(2)').allTextContents()
  assert.deepEqual(mobileNavigation.map((label) => label.trim()),
    ['Home', 'Log water', 'Reminders', 'History'])
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  const drawerNavigation = await page.locator('.mobile-drawer .navigation > .nav-item > span:nth-child(2)').allTextContents()
  assert.deepEqual(drawerNavigation.map((label) => label.trim()),
    ['Home', 'Log water', 'Reminders', 'History', 'Settings'])
  await page.getByRole('button', { name: 'Close navigation menu' }).click()
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'Home' }).click()
  await page.getByRole('button', { name: /Log your first glass/ }).click()
  await page.getByRole('heading', { name: /Log a glass/ }).waitFor()
  await page.getByRole('button', { name: /Enter your first amount/ }).click()
  assert.equal(await page.locator('#custom-amount').evaluate((element) => element === document.activeElement), true)
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'History' }).click()
  assert.equal(await page.getByText('Your week starts with one glass.').count(), 1)
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  await page.locator('.mobile-drawer .nav-item').filter({ hasText: 'Settings' }).click()
  const controlHeights = await page.locator('.profile-settings select').first().evaluate((element) => ({
    height: Math.round(element.getBoundingClientRect().height),
    radius: getComputedStyle(element).borderRadius,
  }))
  assert.ok(controlHeights.height >= 40, `form controls should meet the 40px target: ${JSON.stringify(controlHeights)}`)
  assert.equal(controlHeights.radius, '11px')
  const unitAlignment = await page.locator('.setting-number').first().evaluate((element) => {
    const input = element.querySelector('input').getBoundingClientRect()
    const unit = element.querySelector('small').getBoundingClientRect()
    return { inputRight: input.right, unitLeft: unit.left, verticalOffset: Math.abs((input.top + input.bottom) / 2 - (unit.top + unit.bottom) / 2) }
  })
  assert.ok(unitAlignment.unitLeft >= unitAlignment.inputRight - 1, `unit should remain beside its value: ${JSON.stringify(unitAlignment)}`)
  assert.ok(unitAlignment.verticalOffset < 4, `unit should be vertically centered: ${JSON.stringify(unitAlignment)}`)
  console.log('PASS consistent desktop/mobile/drawer navigation, actionable empty states and form control sizing')

  await page.setViewportSize({ width: 1440, height: 1000 })
  const widths = [320, 360, 390, 560, 768, 780, 781, 1024, 1050, 1280, 1440]
  let viewportChecks = 0
  for (const screen of screens) {
    await page.locator('.sidebar .nav-item').filter({ hasText: screen }).first().click()
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 })
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }))
      assert.ok(dimensions.document <= dimensions.viewport + 1 && dimensions.body <= dimensions.viewport + 1,
        `${screen} overflows at ${width}px: ${JSON.stringify(dimensions)}`)
      viewportChecks += 1
    }
  }
  console.log(`PASS ${viewportChecks} screen/viewport combinations from 320px to 1440px without horizontal overflow`)

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.locator('.sidebar .nav-item').filter({ hasText: 'Home' }).first().click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.keyboard.press('Tab')
  const focusVisible = await page.evaluate(() => {
    const element = document.activeElement
    if (!(element instanceof HTMLElement)) return false
    const style = getComputedStyle(element)
    return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2
  })
  assert.equal(focusVisible, true, 'keyboard focus indicator should be visible')
  console.log('PASS visible keyboard focus indicator')

  const motionBaseline = await page.evaluate(() => ({
    decorativeAnimations: [...document.querySelectorAll('.aquarium-fish, .aquarium-bubble')]
      .filter((element) => getComputedStyle(element).animationName !== 'none').length,
    buttonTransition: getComputedStyle(document.querySelector('.button')).transition,
    easing: getComputedStyle(document.documentElement).getPropertyValue('--quench-ease-out').trim(),
  }))
  assert.equal(motionBaseline.decorativeAnimations, 0)
  assert.match(motionBaseline.buttonTransition, /0\.18s/)
  assert.equal(motionBaseline.easing, 'cubic-bezier(0.23, 1, 0.32, 1)')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reducedMotion = await page.evaluate(() => ({
    animationDuration: getComputedStyle(document.querySelector('.mobile-drawer') || document.body).animationDuration,
    transitionDuration: getComputedStyle(document.querySelector('.button')).transitionDuration,
  }))
  assert.ok(reducedMotion.animationDuration.split(',').every((value) => Number.parseFloat(value) <= 0.01))
  assert.ok(reducedMotion.transitionDuration.split(',').every((value) => Number.parseFloat(value) <= 0.01))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS purposeful motion, consistent interaction timing and reduced-motion support')

  const structure = await page.evaluate(() => ({
    mainLandmarks: document.querySelectorAll('main').length,
    navigationLabels: [...document.querySelectorAll('nav')].every((nav) => Boolean(nav.getAttribute('aria-label'))),
    unnamedButtons: [...document.querySelectorAll('button')].filter((button) => !(button.getAttribute('aria-label') || button.innerText.trim() || button.title)).length,
    unnamedFields: [...document.querySelectorAll('input,select,textarea')].filter((field) => !(field.labels?.length || field.getAttribute('aria-label') || field.getAttribute('aria-labelledby'))).length,
  }))
  assert.equal(structure.mainLandmarks, 1)
  assert.equal(structure.navigationLabels, true)
  assert.equal(structure.unnamedButtons, 0)
  assert.equal(structure.unnamedFields, 0)
  console.log('PASS semantic landmarks and accessible control names')
  assert.deepEqual(runtimeErrors, [])
  console.log('PASS no application runtime errors')
  await page.screenshot({ path: '/tmp/quench-m8-mobile.png', fullPage: true })
  console.log('Screenshot: /tmp/quench-m8-mobile.png')
  await context.close()
} finally {
  if (browser) await browser.close()
  if (server) server.kill('SIGTERM')
}
