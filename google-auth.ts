function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0))
}

export async function verifyGoogleCredential(token: string, clientId: string, expectedNonce: string, androidPresenter?: string): Promise<{
  name?: string
  email: string
  picture?: string
}> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('Google returned an invalid sign-in credential.')

  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]))) as { alg?: unknown; kid?: unknown }
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]))) as {
    iss?: unknown
    aud?: unknown
    azp?: unknown
    exp?: unknown
    iat?: unknown
    nonce?: unknown
    sub?: unknown
    email?: unknown
    email_verified?: unknown
    name?: unknown
    picture?: unknown
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new Error('Google returned an unsupported sign-in credential.')
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  let keySet: { keys?: JsonWebKey[] }
  try {
    const keysResponse = await fetch('https://www.googleapis.com/oauth2/v3/certs', {
      cache: 'no-cache', signal: controller.signal,
    })
    if (!keysResponse.ok) throw new Error('Google sign-in verification is temporarily unavailable.')
    keySet = await keysResponse.json() as { keys?: JsonWebKey[] }
  } catch {
    throw new Error('Could not contact Google to verify your account. Check your connection and try again.')
  } finally {
    clearTimeout(timeout)
  }
  const matchingKey = keySet.keys?.find((key) => (key as JsonWebKey & { kid?: string }).kid === header.kid)
  if (!matchingKey) throw new Error('Google sign-in verification key was not found. Please try again.')

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    matchingKey,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const signedContent = new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  const signature = decodeBase64Url(parts[2])
  const signatureValid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, signature, signedContent)
  if (!signatureValid) throw new Error('Google sign-in credential signature is invalid.')

  const now = Math.floor(Date.now() / 1000)
  const issuerValid = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com'
  // A native client can present a token whose audience is the web/server client.
  const audienceValid = claims.aud === clientId
  const presenterValid = claims.azp === undefined || claims.azp === clientId
    || (androidPresenter !== undefined && claims.azp === androidPresenter)
  if (!audienceValid) throw new Error('Google sign-in audience does not match Quench.')
  if (!presenterValid) throw new Error('Google sign-in presenter does not match the registered Quench client.')
  if (!issuerValid || typeof claims.exp !== 'number' || claims.exp <= now
    || typeof claims.iat !== 'number' || claims.iat > now + 300
    || typeof claims.sub !== 'string' || !claims.sub
    || claims.nonce !== expectedNonce) {
    throw new Error('Google sign-in credential is expired or does not match this sign-in request.')
  }

  const emailVerified = claims.email_verified === true || claims.email_verified === 'true'
  if (typeof claims.email !== 'string' || !claims.email || !emailVerified) {
    throw new Error('Google did not return a verified email address.')
  }

  return {
    email: claims.email,
    ...(typeof claims.name === 'string' && claims.name ? { name: claims.name } : {}),
    ...(typeof claims.picture === 'string' && /^https:\/\//.test(claims.picture) ? { picture: claims.picture } : {}),
  }
}
