import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

/** Loads src/config/env.js in a fresh process (it reads process.env once, at import). */
function loadEnv(vars) {
  const code = "const { env } = await import('./src/config/env.js'); console.log(JSON.stringify({ clientUrl: env.clientUrl, origins: env.clientOrigins, callback: env.github.callbackUrl }))"
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
      env: { PATH: process.env.PATH, MONGO_URI: 'mongodb://x', JWT_SECRET: 't', FIREBASE_PROJECT_ID: 'x', ...vars },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return JSON.parse(out.toString().trim().split('\n').at(-1))
  } catch (err) {
    return { error: err.stderr.toString() }
  }
}

test('CLIENT_URL is reduced to an exact origin (browsers reject a trailing slash in CORS)', () => {
  const env = loadEnv({ CLIENT_URL: 'https://orchestra-omega-three.vercel.app/' })
  assert.equal(env.clientUrl, 'https://orchestra-omega-three.vercel.app')
  assert.equal(env.callback, 'https://orchestra-omega-three.vercel.app/api/github/callback')
})

test('CLIENT_URL may list several origins; the first is used for links', () => {
  const env = loadEnv({ CLIENT_URL: ' https://app.vercel.app/ , http://localhost:5173,https://app.vercel.app' })
  assert.deepEqual(env.origins, ['https://app.vercel.app', 'http://localhost:5173'])
  assert.equal(env.clientUrl, 'https://app.vercel.app')
})

test('a CLIENT_URL without a scheme stops the server with a clear message', () => {
  assert.match(loadEnv({ CLIENT_URL: 'app.vercel.app' }).error, /CLIENT_URL contains an invalid URL/)
})

test('CLIENT_URL defaults to the Vite dev server', () => {
  assert.deepEqual(loadEnv({}).origins, ['http://localhost:5173'])
})
