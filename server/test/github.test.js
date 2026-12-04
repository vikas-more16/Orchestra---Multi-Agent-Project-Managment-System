import assert from 'node:assert/strict'
import { test } from 'node:test'
import { branchNameFor, commitTitle, findTaskKeys, isValidBranchName } from '../src/github/keys.js'

process.env.JWT_SECRET ??= 'test-secret'
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:1/test'
process.env.FIREBASE_PROJECT_ID ??= 'test'
const secrets = await import('../src/utils/secrets.js')

test('task keys are found in branch names, commit messages and PR titles', () => {
  assert.deepEqual(findTaskKeys('MBP', 'feature/MBP-12-login'), ['MBP-12'])
  assert.deepEqual(findTaskKeys('MBP', 'mbp-12_login'), ['MBP-12'], 'case and underscores do not matter')
  assert.deepEqual(findTaskKeys('MBP', 'MBP-012: fix'), ['MBP-12'], 'leading zeros are normalised')
  assert.deepEqual(findTaskKeys('MBP', 'Fix MBP-3 and MBP-4', 'MBP-3 again'), ['MBP-3', 'MBP-4'], 'deduplicated across texts')
})

test('keys must stand alone', () => {
  assert.deepEqual(findTaskKeys('MBP', 'XMBP-3 MBP-45x MBP-1234567 SMBP-9'), [])
  assert.deepEqual(findTaskKeys('MBP', 'OTHER-12'), [])
  assert.deepEqual(findTaskKeys('MBP', null, undefined, ''), [])
})

test('branch names for tasks are git-safe and contain the key', () => {
  assert.equal(branchNameFor('MBP-12', 'Build the Login Form (OAuth + 2FA)'), 'MBP-12-build-the-login-form-oauth-2fa')
  assert.equal(branchNameFor('MBP-3', '!!!'), 'MBP-3')
  const long = branchNameFor('MBP-1', 'a very long title that keeps going and going beyond any reasonable length')
  assert.ok(long.length <= 47 && !long.endsWith('-'))
  assert.ok(isValidBranchName(long))
})

test('branch name validation follows git ref rules', () => {
  for (const ok of ['MBP-12-x', 'feature/MBP-1', 'release_1.2']) assert.ok(isValidBranchName(ok), ok)
  for (const bad of ['', 'a..b', '/x', 'x/', 'a b', 'x.lock', 'a//b', 'a/.b', '-x', 'x@{1}']) assert.ok(!isValidBranchName(bad), bad)
})

test('commit titles are the first line', () => {
  assert.equal(commitTitle('MBP-1: add login\n\nLonger body'), 'MBP-1: add login')
})

test('stored tokens round-trip and tampering is detected', () => {
  const stored = secrets.encryptSecret('ghp_example')
  assert.notEqual(stored, 'ghp_example')
  assert.equal(secrets.decryptSecret(stored), 'ghp_example')
  // Change the ciphertext's first character: the last one may only hold base64 padding bits, which
  // decode to the same bytes.
  const [iv, tag, data] = stored.split('.')
  const tampered = [iv, tag, (data[0] === 'A' ? 'B' : 'A') + data.slice(1)].join('.')
  assert.equal(secrets.decryptSecret(tampered), null)
  assert.equal(secrets.decryptSecret('garbage'), null)
})

test('webhook signatures are verified against the raw body', async () => {
  const crypto = await import('node:crypto')
  const body = Buffer.from('{"zen":"Keep it simple."}')
  const good = `sha256=${crypto.createHmac('sha256', secrets.webhookSecret).update(body).digest('hex')}`
  assert.ok(secrets.verifyWebhookSignature(body, good))
  assert.ok(!secrets.verifyWebhookSignature(Buffer.from('{"zen":"tampered"}'), good))
  assert.ok(!secrets.verifyWebhookSignature(body, 'sha256=00'))
  assert.ok(!secrets.verifyWebhookSignature(body, undefined))
})
