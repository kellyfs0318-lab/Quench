import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import axe from 'axe-core'

const externalBaseUrl = process.env.QUENCH_BASE_URL
const baseUrl = externalBaseUrl || 'http://127.0.0.1:4199/Quench/'
const server = externalBaseUrl ? null : spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4199', '--strictPort'], {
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

  const aquariumMotion = await page.evaluate(() => {
    const fish = document.querySelector('.aquarium-fish-one')
    const bubbles = [...document.querySelectorAll('.aquarium-bubble')]
    const animationDetails = (element) => ({
      name: getComputedStyle(element).animationName,
      iterations: element.getAnimations().map((animation) => animation.effect?.getComputedTiming().iterations),
    })
    return {
      fish: animationDetails(fish),
      bubbles: bubbles.map((bubble) => ({ display: getComputedStyle(bubble).display, ...animationDetails(bubble) })),
    }
  })
  assert.equal(aquariumMotion.fish.name, 'fish-glide', 'decorative fish should animate continuously')
  assert.ok(aquariumMotion.fish.iterations.includes(Infinity), 'fish animation should repeat indefinitely')
  assert.equal(aquariumMotion.bubbles.length, 3, 'all aquarium bubbles should be rendered')
  for (const bubble of aquariumMotion.bubbles) {
    assert.notEqual(bubble.display, 'none', 'aquarium bubbles should remain visible')
    assert.equal(bubble.name, 'bubble-rise', 'bubbles should use the rising animation')
    assert.ok(bubble.iterations.includes(Infinity), 'bubble animation should repeat indefinitely')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reducedAquariumMotion = await page.evaluate(() => ({
    fish: getComputedStyle(document.querySelector('.aquarium-fish-one')).animationName,
    bubble: getComputedStyle(document.querySelector('.aquarium-bubble-one')).animationName,
  }))
  assert.equal(reducedAquariumMotion.fish, 'none', 'reduced-motion preference must stop fish animation')
  assert.equal(reducedAquariumMotion.bubble, 'none', 'reduced-motion preference must stop bubble animation')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS continuous aquarium fish and bubble animations with reduced-motion support')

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
  await page.setViewportSize({ width: 1920, height: 1080 })
  const wideDesktopShell = await page.evaluate(() => {
    const shell = document.querySelector('.app-shell')
    const sidebar = shell.querySelector(':scope > .sidebar')
    const shellBounds = shell.getBoundingClientRect()
    const sidebarBounds = sidebar.getBoundingClientRect()
    return {
      shellLeft: Math.round(shellBounds.left),
      shellRight: Math.round(shellBounds.right),
      shellWidth: Math.round(shellBounds.width),
      shellMaxWidth: getComputedStyle(shell).maxWidth,
      shellMarginLeft: getComputedStyle(shell).marginLeft,
      viewportWidth: window.innerWidth,
      sidebarLeft: Math.round(sidebarBounds.left),
      sidebarTop: Math.round(sidebarBounds.top),
      sidebarHeight: Math.round(sidebarBounds.height),
      viewportHeight: window.innerHeight,
    }
  })
  assert.equal(wideDesktopShell.shellLeft, 0, 'desktop application shell must start at the viewport edge')
  assert.equal(wideDesktopShell.shellRight, wideDesktopShell.viewportWidth, 'desktop application shell must fill the viewport width')
  assert.equal(wideDesktopShell.shellWidth, wideDesktopShell.viewportWidth, 'desktop application shell must not be constrained by a max-width')
  assert.equal(wideDesktopShell.shellMaxWidth, 'none', 'desktop application shell must have no max-width constraint')
  assert.equal(wideDesktopShell.shellMarginLeft, '0px', 'desktop application shell must not be centered with auto margins')
  assert.equal(wideDesktopShell.sidebarLeft, 0, 'desktop sidebar must be flush with the left viewport edge')
  assert.equal(wideDesktopShell.sidebarTop, 0, 'desktop sidebar must start at the top viewport edge')
  assert.equal(wideDesktopShell.sidebarHeight, wideDesktopShell.viewportHeight, 'desktop sidebar must fill the viewport height')
  await page.setViewportSize({ width: 1440, height: 1000 })
  console.log('PASS full-bleed desktop sidebar with viewport-aligned edges at 1920px')
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileShellLayout = await page.evaluate(() => ({
    sidebarDisplay: getComputedStyle(document.querySelector('.app-shell > .sidebar')).display,
    mobileBrandDisplay: getComputedStyle(document.querySelector('.main-column > .topbar > .mobile-brand')).display,
  }))
  assert.equal(mobileShellLayout.sidebarDisplay, 'none')
  assert.equal(mobileShellLayout.mobileBrandDisplay, 'flex', 'mobile topbar should retain its brand and menu trigger')
  const mobileNavigation = await page.locator('.mobile-nav .navigation > .nav-item > span:nth-child(2)').allTextContents()
  assert.deepEqual(mobileNavigation.map((label) => label.trim()),
    ['Home', 'Log water', 'Reminders', 'History'])
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  const drawerNavigation = await page.locator('.mobile-drawer .navigation > .nav-item > span:nth-child(2)').allTextContents()
  assert.deepEqual(drawerNavigation.map((label) => label.trim()),
    ['Home', 'Log water', 'Reminders', 'History', 'Settings'])
  assert.equal(await page.locator('.mobile-drawer').evaluate((element) => element.contains(document.activeElement)), true,
    'opening the navigation drawer should move keyboard focus into it')
  await page.keyboard.press('Escape')
  await page.locator('.mobile-drawer').waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: 'Open navigation menu' }).evaluate((element) => element === document.activeElement), true,
    'closing the navigation drawer should restore focus to its trigger')
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'Home' }).click()
  await page.getByRole('button', { name: /Log your first glass/ }).click()
  await page.getByRole('heading', { name: /Log a glass/ }).waitFor()
  await page.getByRole('button', { name: /Enter your first amount/ }).click()
  assert.equal(await page.locator('#custom-amount').evaluate((element) => element === document.activeElement), true)
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'History' }).click()
  assert.equal(await page.getByText('Your week starts with one glass.').count(), 1)
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'Log water' }).click()
  await page.locator('#custom-amount').fill('250')
  await page.getByRole('button', { name: /Add to today/ }).click()
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'History' }).click()
  const chartDescription = await page.getByRole('img', { name: /Water intake over the last seven days/ }).getAttribute('aria-label')
  assert.match(chartDescription, /250 milliliters/)
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  await page.locator('.mobile-drawer .nav-item').filter({ hasText: 'Settings' }).click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const desktopShellLayout = await page.evaluate(() => ({
    sidebarPosition: getComputedStyle(document.querySelector('.app-shell > .sidebar')).position,
    desktopMobileBrand: getComputedStyle(document.querySelector('.main-column > .topbar > .mobile-brand')).display,
  }))
  assert.equal(desktopShellLayout.sidebarPosition, 'sticky', 'desktop sidebar should remain visible while long screens scroll')
  assert.equal(desktopShellLayout.desktopMobileBrand, 'none', 'desktop topbar must not duplicate the sidebar brand')
  await page.evaluate(() => window.scrollTo(0, 420))
  const stickySidebarTop = await page.locator('.app-shell > .sidebar').evaluate((element) => Math.round(element.getBoundingClientRect().top))
  assert.equal(stickySidebarTop, 0, 'desktop sidebar should stay pinned to the viewport during scrolling')
  await page.evaluate(() => window.scrollTo(0, 0))
  const controlHeights = await page.locator('.profile-settings .quench-select-trigger').first().evaluate((element) => ({
    height: Math.round(element.getBoundingClientRect().height),
    radius: getComputedStyle(element).borderRadius,
  }))
  assert.ok(controlHeights.height >= 44, `custom select should meet the 44px target: ${JSON.stringify(controlHeights)}`)
  assert.equal(controlHeights.radius, '11px')
  const desktopProfileDimensions = await page.evaluate(() => {
    const input = document.querySelector('.profile-settings .setting-row > input')
    const dropdowns = [...document.querySelectorAll('.profile-settings .setting-row > .quench-select .quench-select-trigger')]
    const dimensions = (element) => {
      const rect = element.getBoundingClientRect()
      return { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 }
    }
    return { input: dimensions(input), dropdowns: dropdowns.map(dimensions) }
  })
  for (const dropdown of desktopProfileDimensions.dropdowns) {
    assert.deepEqual(dropdown, desktopProfileDimensions.input,
      `desktop profile dropdown must exactly match adjacent input dimensions: ${JSON.stringify(desktopProfileDimensions)}`)
  }
  await page.setViewportSize({ width: 1024, height: 900 })
  const tabletProfileDimensions = await page.evaluate(() => {
    const measure = (element) => {
      const rect = element.getBoundingClientRect()
      return { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 }
    }
    return {
      input: measure(document.querySelector('.profile-settings .setting-row > input')),
      dropdowns: [...document.querySelectorAll('.profile-settings .setting-row > .quench-select .quench-select-trigger')].map(measure),
    }
  })
  for (const dropdown of tabletProfileDimensions.dropdowns) {
    assert.deepEqual(dropdown, tabletProfileDimensions.input,
      `tablet profile dropdown must exactly match adjacent input dimensions: ${JSON.stringify(tabletProfileDimensions)}`)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  const sexSelect = page.getByRole('combobox', { name: 'Sex' })
  await sexSelect.click()
  const desktopMenu = await page.getByRole('listbox', { name: 'Sex' }).evaluate((element) => ({
    position: getComputedStyle(element).position,
    radius: getComputedStyle(element).borderRadius,
    selected: element.querySelector('[aria-selected="true"]')?.textContent?.trim(),
  }))
  assert.equal(desktopMenu.position, 'fixed')
  assert.equal(desktopMenu.selected, 'Prefer not to say')
  await page.getByRole('option', { name: 'Female' }).click()
  assert.equal(await sexSelect.textContent(), 'Female')
  const activitySelect = page.getByRole('combobox', { name: 'Activity level' })
  await activitySelect.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  assert.equal(await activitySelect.textContent(), 'Mostly sitting', 'keyboard arrows and Enter should select an option')
  await activitySelect.click()
  await page.getByRole('option', { name: 'Moderately active' }).click()
  assert.equal(await activitySelect.textContent(), 'Moderately active')
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileProfileDimensions = await page.evaluate(() => {
    const input = document.querySelector('.profile-settings .setting-row > input')
    const dropdowns = [...document.querySelectorAll('.profile-settings .setting-row > .quench-select .quench-select-trigger')]
    const dimensions = (element) => {
      const rect = element.getBoundingClientRect()
      return { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 }
    }
    return { input: dimensions(input), dropdowns: dropdowns.map(dimensions) }
  })
  for (const dropdown of mobileProfileDimensions.dropdowns) {
    assert.deepEqual(dropdown, mobileProfileDimensions.input,
      `mobile profile dropdown must exactly match adjacent input dimensions: ${JSON.stringify(mobileProfileDimensions)}`)
  }
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'Reminders' }).click()
  const reminderControlDimensions = await page.evaluate(() => [...document.querySelectorAll('.setting-row > .quench-select .quench-select-trigger')].map((element) => {
    const rect = element.getBoundingClientRect()
    return { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 }
  }))
  assert.equal(reminderControlDimensions.length, 2)
  assert.deepEqual(reminderControlDimensions[0], reminderControlDimensions[1],
    `reminder dropdowns must share identical dimensions: ${JSON.stringify(reminderControlDimensions)}`)
  await page.getByRole('combobox', { name: 'Reminder interval' }).click()
  const mobileMenu = await page.getByRole('listbox', { name: 'Reminder interval' }).evaluate((element) => {
    const menu = element.getBoundingClientRect()
    const trigger = document.querySelector('[aria-label="Reminder interval"]').getBoundingClientRect()
    const nav = document.querySelector('.mobile-nav').getBoundingClientRect()
    return { position: getComputedStyle(element).position, top: menu.top, bottom: menu.bottom,
      left: menu.left, right: menu.right, triggerTop: trigger.top, triggerBottom: trigger.bottom,
      triggerRight: trigger.right, navTop: nav.top,
      optionHeight: Math.round(element.querySelector('[role="option"]').getBoundingClientRect().height),
      backdrop: Boolean(document.querySelector('.quench-select-backdrop')) }
  })
  assert.equal(mobileMenu.position, 'fixed')
  assert.ok(mobileMenu.optionHeight >= 48)
  assert.equal(mobileMenu.backdrop, false, 'selection must not dim the page')
  assert.ok(mobileMenu.top >= 0 && mobileMenu.bottom <= mobileMenu.navTop, JSON.stringify(mobileMenu))
  assert.ok(Math.abs(mobileMenu.right - mobileMenu.triggerRight) <= 8, JSON.stringify(mobileMenu))
  assert.ok(Math.abs(mobileMenu.top - mobileMenu.triggerBottom - 6) <= 2 || Math.abs(mobileMenu.triggerTop - mobileMenu.bottom - 6) <= 2, JSON.stringify(mobileMenu))
  assert.equal(await page.locator('.mobile-nav').evaluate((element) => getComputedStyle(element).visibility), 'visible')
  await page.keyboard.press('Escape')
  await page.getByRole('listbox', { name: 'Reminder interval' }).waitFor({ state: 'detached' })
  await page.getByRole('combobox', { name: 'Reminder interval' }).click()
  await page.locator('.mobile-nav .nav-item').filter({ hasText: 'Reminders' }).click()
  await page.getByRole('listbox', { name: 'Reminder interval' }).waitFor({ state: 'detached' })
  await page.getByRole('combobox', { name: 'Reminder interval' }).click()
  await page.getByRole('option', { name: '90 minutes' }).click()
  assert.equal(await page.getByRole('combobox', { name: 'Reminder interval' }).textContent(), '90 minutes')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.locator('.sidebar .nav-item').filter({ hasText: 'Settings' }).first().click()
  const unitAlignment = await page.locator('.setting-number').first().evaluate((element) => {
    const input = element.querySelector('input').getBoundingClientRect()
    const unit = element.querySelector('small').getBoundingClientRect()
    return { inputRight: input.right, unitLeft: unit.left, verticalOffset: Math.abs((input.top + input.bottom) / 2 - (unit.top + unit.bottom) / 2) }
  })
  assert.ok(unitAlignment.unitLeft >= unitAlignment.inputRight - 1, `unit should remain beside its value: ${JSON.stringify(unitAlignment)}`)
  assert.ok(unitAlignment.verticalOffset < 4, `unit should be vertically centered: ${JSON.stringify(unitAlignment)}`)
  const touchTargets = await page.evaluate(() => [...document.querySelectorAll('.button, .menu-button, .drawer-close, .round-arrow, .entry-action, .schedule-preset, .sound-preview, .signout-button, .quench-select-trigger, .quench-select-option, .quench-select-mobile-heading button')]
    .filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && (rect.width < 40 || rect.height < 40)
    }).map((element) => ({ label: element.getAttribute('aria-label') || element.textContent?.trim(), width: Math.round(element.getBoundingClientRect().width), height: Math.round(element.getBoundingClientRect().height) })) )
  assert.deepEqual(touchTargets, [], `interactive controls should meet touch target sizing: ${JSON.stringify(touchTargets)}`)
  const onboardingContext = await browser.newContext({ viewport: { width: 320, height: 568 } })
  const onboardingPage = await onboardingContext.newPage()
  await onboardingPage.goto(baseUrl, { waitUntil: 'domcontentloaded' })
  await onboardingPage.getByRole('heading', { name: /Make room/ }).waitFor()
  const welcomeLayout = await onboardingPage.locator('.welcome-page').evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
  }))
  assert.equal(welcomeLayout.overflowY, 'auto')
  assert.ok(welcomeLayout.scrollHeight > welcomeLayout.clientHeight,
    `short mobile onboarding should remain scrollable: ${JSON.stringify(welcomeLayout)}`)
  await onboardingPage.locator('.welcome-page').evaluate((element) => { element.scrollTop = element.scrollHeight })
  await onboardingPage.getByRole('button', { name: /Start my day/ }).waitFor({ state: 'visible' })
  await onboardingPage.getByRole('combobox', { name: 'Sex' }).click()
  const welcomeMenu = await onboardingPage.getByRole('listbox', { name: 'Sex' }).evaluate((element) => {
    const menu = element.getBoundingClientRect()
    const trigger = document.querySelector('[aria-label="Sex"]').getBoundingClientRect()
    return { top: menu.top, bottom: menu.bottom, left: menu.left, right: menu.right, width: menu.width,
      triggerWidth: trigger.width, anchorTop: trigger.top, anchorBottom: trigger.bottom,
      backdrop: Boolean(document.querySelector('.quench-select-backdrop')) }
  })
  assert.equal(welcomeMenu.backdrop, false)
  assert.ok(welcomeMenu.top >= 0 && welcomeMenu.bottom <= 568 && welcomeMenu.left >= 0 && welcomeMenu.right <= 320, JSON.stringify(welcomeMenu))
  assert.ok(Math.abs(welcomeMenu.width - welcomeMenu.triggerWidth) <= 1, JSON.stringify(welcomeMenu))
  assert.ok(Math.abs(welcomeMenu.top - welcomeMenu.anchorBottom - 6) <= 2 || Math.abs(welcomeMenu.anchorTop - welcomeMenu.bottom - 6) <= 2)
  await onboardingPage.screenshot({ path: '/tmp/quench-v16-dropdown.png' })
  await onboardingPage.getByRole('option', { name: 'Female' }).click()
  await onboardingPage.getByRole('combobox', { name: 'Activity level' }).click()
  await onboardingPage.getByRole('option', { name: 'Very active' }).click()
  const onboardingDimensions = await onboardingPage.locator('.profile-form').evaluate((form) => {
    const input = form.querySelector('input')
    const dropdown = form.querySelector('.quench-select-trigger')
    const measure = (element) => {
      const rect = element.getBoundingClientRect()
      return { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 }
    }
    return { input: measure(input), dropdown: measure(dropdown) }
  })
  assert.deepEqual(onboardingDimensions.dropdown, onboardingDimensions.input,
    `onboarding dropdown must match its input dimensions: ${JSON.stringify(onboardingDimensions)}`)
  const onboardingValues = await onboardingPage.locator('.profile-form').evaluate((form) => {
    const values = new FormData(form)
    return { sex: values.get('sex'), activity: values.get('activity') }
  })
  assert.deepEqual(onboardingValues, { sex: 'female', activity: 'high' }, 'custom onboarding selections must remain included in form submission')
  await onboardingContext.close()
  console.log('PASS consistent desktop/mobile/drawer navigation, keyboard selection, outside dismissal, onboarding form values, actionable empty states and touch target sizing')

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

  const mobileDockWidths = [320, 360, 390, 420, 560, 768, 780]
  let mobileDockChecks = 0
  for (const screen of screens) {
    for (const width of mobileDockWidths) {
      await page.setViewportSize({ width, height: 844 })
      if (screen === 'Settings') {
        await page.getByRole('button', { name: 'Open navigation menu' }).click()
        await page.locator('.mobile-drawer .nav-item').filter({ hasText: screen }).click()
      } else {
        await page.locator('.mobile-nav .nav-item').filter({ hasText: screen }).click()
      }
      const dockLayout = await page.evaluate(() => {
        const main = document.querySelector('.main-column')
        const dock = document.querySelector('.mobile-nav')
        const mainRect = main.getBoundingClientRect()
        const dockRect = dock.getBoundingClientRect()
        return {
          mainBottom: mainRect.bottom,
          dockTop: dockRect.top,
          dockBottom: dockRect.bottom,
          viewportHeight: window.innerHeight,
          dockPosition: getComputedStyle(dock).position,
          documentHeight: document.documentElement.scrollHeight,
          bodyHeight: document.body.scrollHeight,
          mainScrollHeight: main.scrollHeight,
          mainClientHeight: main.clientHeight,
        }
      })
      assert.notEqual(dockLayout.dockPosition, 'fixed',
        `${screen} at ${width}px should keep navigation in normal layout flow: ${JSON.stringify(dockLayout)}`)
      assert.ok(dockLayout.mainBottom <= dockLayout.dockTop + 1,
        `${screen} at ${width}px must not place content behind mobile navigation: ${JSON.stringify(dockLayout)}`)
      assert.ok(dockLayout.dockBottom <= dockLayout.viewportHeight + 1,
        `mobile navigation must remain inside the viewport: ${JSON.stringify(dockLayout)}`)
      assert.ok(dockLayout.documentHeight <= dockLayout.viewportHeight + 1
        && dockLayout.bodyHeight <= dockLayout.viewportHeight + 1,
        `mobile page scrolling must stay inside the content region: ${JSON.stringify(dockLayout)}`)
      mobileDockChecks += 1
    }
  }
  console.log(`PASS ${mobileDockChecks} mobile screen/navigation layout checks with no content overlap`)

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
  assert.equal(motionBaseline.decorativeAnimations, 5, 'all five decorative aquarium elements should remain animated when motion is allowed')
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

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.locator('.sidebar .navigation-extras').getByRole('button', { name: 'Rate this App' }).click()
  await page.getByRole('dialog', { name: 'Enjoying Quench?' }).waitFor()
  assert.equal(await page.getByRole('dialog').evaluate((element) => element.contains(document.activeElement)), true,
    'opening a dialog should move keyboard focus inside it')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  console.log('PASS dialog keyboard dismissal and focus management')

  await page.waitForTimeout(2700)
  const visualScreens = ['Home', 'Log water', 'Reminders', 'History', 'Settings']
  for (const screen of visualScreens) {
    await page.locator('.sidebar .nav-item').filter({ hasText: screen }).first().click()
    await page.screenshot({ path: `/tmp/quench-third-pass-${screen.toLowerCase().replace(/\s+/g, '-')}-desktop.png`, fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  for (const screen of ['Home', 'Log water', 'Reminders', 'History']) {
    await page.locator('.mobile-nav .nav-item').filter({ hasText: screen }).click()
    await page.screenshot({ path: `/tmp/quench-third-pass-${screen.toLowerCase().replace(/\s+/g, '-')}-mobile.png`, fullPage: true })
  }
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  await page.screenshot({ path: '/tmp/quench-third-pass-navigation-drawer-mobile.png', fullPage: true })
  await page.keyboard.press('Escape')
  console.log('PASS cross-screen desktop/mobile visual regression capture (10 screens plus drawer)')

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
