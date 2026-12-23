import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'

const root = path.resolve('dist')
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' }
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return }
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream')
    res.end(await readFile(file))
  } catch { res.writeHead(404).end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'synthetic-key', alg: 'RS256' }
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const android = '914665042649-nkeup1footoha664n1eorfsr1tkufmtq.apps.googleusercontent.com'
let attempt = 0
let browser
try {
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  await page.exposeFunction('testGoogleCredential', ({ serverClientId, nonce }) => {
    const now = Math.floor(Date.now() / 1000)
    const claims = { iss: 'https://accounts.google.com', aud: serverClientId, azp: ++attempt === 1 ? 'unknown.apps.googleusercontent.com' : android, exp: now + 600, iat: now, sub:'synthetic-sub', nonce, email:'test@example.com', email_verified:true, name:'Quench Test' }
    const message = encode({ alg:'RS256', kid:key.kid }) + '.' + encode(claims)
    return { credential: message + '.' + sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64url') }
  })
  await page.addInitScript(() => {
    window.androidBridge = {}
    window.Capacitor = {
      PluginHeaders: [
        { name: 'GoogleAuth', methods: [{ name: 'signIn', rtype: 'promise' }, { name: 'signOut', rtype:'promise' }] },
        { name: 'HydrationReminder', methods: ['checkNotificationPermission','requestNotificationPermission','configure'].map(name => ({ name, rtype:'promise' })) },
      ],
      nativePromise: (plugin, method, args) => plugin === 'GoogleAuth' && method === 'signIn'
        ? window.testGoogleCredential(args)
        : Promise.resolve({ granted: true, enabled: true, interval: 60 })
    }
  })
  await page.route('https://www.googleapis.com/oauth2/v3/certs', route => route.fulfill({ json: { keys: [key] }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.goto(base)
  const button = page.getByRole('button', { name: 'Sign in with Google' })
  await button.click()
  await page.getByRole('alert').filter({ hasText: 'presenter does not match' }).waitFor({ state: 'visible' })
  assert.equal(await button.isEnabled(), true)
  console.log('PASS: rejected credential shows persistent inline alert and allows retry')
  await button.click()
  await page.locator('.app-shell').waitFor({ state: 'visible' })
  await page.getByText('test@example.com', { exact: true }).waitFor({ state: 'attached' })
  console.log('PASS: signed Android-presenter credential opens dashboard')
  await page.reload()
  await page.locator('.app-shell').waitFor({ state: 'visible' })
  await page.getByText('test@example.com', { exact: true }).waitFor({ state: 'attached' })
  console.log('PASS: verified identity persists after reload')
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}

