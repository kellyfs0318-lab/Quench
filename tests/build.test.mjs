import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()

test('build output includes the React entry and existing Quench metadata', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8')
  assert.match(html, /assets\/index-[\w-]+\.js/)
  assert.match(html, /href="\/Quench\/manifest\.webmanifest"/)
  assert.match(html, /href="\/Quench\/quench-icon\.svg"/)
  assert.doesNotMatch(html, /<script type="module" src="\/main\.tsx"><\/script>/)
})

test('PWA shell assets are present beside the deployed page', async () => {
  for (const file of ['service-worker.js', 'manifest.webmanifest', 'quench-icon.svg', 'quench-icon-192.png', 'quench-icon-512.png']) {
    await access(path.join(root, file))
  }
})

test('manifest includes standard install icon sizes', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.webmanifest'), 'utf8'))
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.type === 'image/png'))
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.type === 'image/png'))
})

test('editable source template preserves the application style baseline', async () => {
  const template = await readFile(path.join(root, 'index.template.html'), 'utf8')
  assert.match(template, /<style\b/)
  assert.match(template, /<div id="root"><\/div>/)
  assert.match(template, /src="\/main\.tsx"/)
})


test('Android background reminder scheduler is native and independent of the WebView timer', async () => {
  const worker = await readFile(path.join(root, 'android/app/src/main/java/com/senaganlex/quench/notifications/HydrationReminderWorker.java'), 'utf8')
  const scheduler = await readFile(path.join(root, 'android/app/src/main/java/com/senaganlex/quench/notifications/HydrationReminderScheduler.java'), 'utf8')
  const plugin = await readFile(path.join(root, 'android/app/src/main/java/com/senaganlex/quench/notifications/HydrationReminderPlugin.java'), 'utf8')
  const manifest = await readFile(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
  assert.match(scheduler, /enqueueUniqueWork/)
  assert.match(scheduler, /ExistingWorkPolicy\.APPEND_OR_REPLACE/)
  assert.match(scheduler, /KEY_SCHEDULE_VERSION/)
  assert.match(scheduler, /ExistingWorkPolicy\.REPLACE/)
  assert.match(worker, /HydrationReminderScheduler\.scheduleNext/)
  assert.doesNotMatch(manifest, /SCHEDULE_EXACT_ALARM/)
  assert.match(worker, /NotificationManagerCompat\.from\(context\)\.notify/)
  assert.match(worker, /checkSelfPermission\(context, Manifest\.permission\.POST_NOTIFICATIONS\)/)
  assert.match(worker, /isWithinActiveHours/)
  assert.ok(plugin.includes('@CapacitorPlugin(') && plugin.includes('name = "HydrationReminder"'))
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/)
})
