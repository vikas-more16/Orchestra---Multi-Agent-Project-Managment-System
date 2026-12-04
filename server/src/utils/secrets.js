import crypto from 'node:crypto'
import { env } from '../config/env.js'

// Keys are derived from JWT_SECRET so no extra configuration is needed. Rotating JWT_SECRET
// signs everyone out and also invalidates stored GitHub tokens (people simply reconnect).
const derive = (label) => crypto.createHmac('sha256', env.jwtSecret).update(label).digest()
const TOKEN_KEY = derive('orchestra:github-token:v1')

/** Encrypts a secret (a GitHub access token) for storage: AES-256-GCM, "iv.tag.ciphertext" in base64url. */
export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', TOKEN_KEY, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.')
}

/** Returns the plain secret, or null when it cannot be decrypted (wrong key or tampered data). */
export function decryptSecret(stored) {
  try {
    const [iv, tag, data] = String(stored).split('.').map((p) => Buffer.from(p, 'base64url'))
    const decipher = crypto.createDecipheriv('aes-256-gcm', TOKEN_KEY, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** Shared secret GitHub signs webhook deliveries with. */
export const webhookSecret = derive('orchestra:github-webhook:v1').toString('hex')

/** Constant-time check of GitHub's X-Hub-Signature-256 header against the raw request body. */
export function verifyWebhookSignature(rawBody, header) {
  if (!header?.startsWith('sha256=')) return false
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex')}`)
  const given = Buffer.from(header)
  return expected.length === given.length && crypto.timingSafeEqual(expected, given)
}
