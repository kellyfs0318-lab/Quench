import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { verifyGoogleCredential } from '../google-auth.ts'

const web = 'web.apps.googleusercontent.com'
const android = 'android.apps.googleusercontent.com'
const nonce = 'test-nonce'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256' }
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
function token(overrides = {}) {
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: 'https://accounts.google.com', aud: web, azp: web, exp: now + 600, iat: now, sub: 'test-user', nonce, email: 'example@example.com', email_verified: true, name: 'Example', ...overrides }
  const message = encode({ alg: 'RS256', kid: 'test-key' }) + '.' + encode(claims)
  return message + '.' + sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64url')
}
test('Google token validation accepts trusted web and Android presenters, and rejects unauthorized credentials', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ keys: [jwk] })))
  assert.equal((await verifyGoogleCredential(token(), web, nonce)).name, 'Example')
  assert.equal((await verifyGoogleCredential(token({ azp: android }), web, nonce, android)).email, 'example@example.com')
  await assert.rejects(verifyGoogleCredential(token({ azp: android }), web, nonce), /presenter/)
  await assert.rejects(verifyGoogleCredential(token({ azp: 'attacker.apps.googleusercontent.com' }), web, nonce, android), /presenter/)
  await assert.rejects(verifyGoogleCredential(token({ aud: android, azp: android }), web, nonce, android), /audience/)
  await assert.rejects(verifyGoogleCredential(token({ nonce: 'wrong' }), web, nonce, android), /does not match/)
  await assert.rejects(verifyGoogleCredential(token({ exp: 1 }), web, nonce, android), /expired/)
  await assert.rejects(verifyGoogleCredential(token({ iss: 'https://example.com' }), web, nonce, android), /does not match/)
  await assert.rejects(verifyGoogleCredential(token({ email_verified: false }), web, nonce, android), /verified email/)
  const [header, payload, signature] = token().split('.')
  await assert.rejects(verifyGoogleCredential(header + '.' + payload + '.' + Buffer.alloc(Buffer.from(signature, 'base64url').length).toString('base64url'), web, nonce, android), /signature/)
})
test('Google key network failure produces a retryable message', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline') })
  await assert.rejects(verifyGoogleCredential(token(), web, nonce), /Check your connection/)
})

