import assert from 'node:assert/strict'
import test from 'node:test'
import { LLMError, parseApiKeys, runWithKeyFailover } from '../src/ai/llm.js'

test('parseApiKeys collects and deduplicates keys from LLM_API_KEYS, LLM_API_KEY, and numbered keys', () => {
  const keys = parseApiKeys({
    LLM_API_KEYS: 'k1, k2\nk3',
    LLM_API_KEY: 'k2,k4',
    LLM_API_KEY_1: 'k5',
    LLM_API_KEY_2: 'k6',
    LLM_API_KEY_10: 'k7',
  })
  assert.deepEqual(keys, ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7'])
})

test('runWithKeyFailover switches to the next key when the current key is rate-limited (429)', async () => {
  const calls = []
  const pool = [
    {
      index: 1,
      cooldownUntil: 0,
      disabled: false,
      client: {
        chat: {
          completions: {
            create: async () => {
              calls.push(1)
              const err = new Error('Rate limit reached')
              err.status = 429
              throw err
            },
          },
        },
      },
    },
    {
      index: 2,
      cooldownUntil: 0,
      disabled: false,
      client: {
        chat: {
          completions: {
            create: async () => {
              calls.push(2)
              return { choices: [{ message: { content: '{}' } }], usage: { total_tokens: 10 } }
            },
          },
        },
      },
    },
  ]

  let active = 0
  const result = await runWithKeyFailover(pool, active, 'test-model', 100, { model: 'test-model' }, {
    now: () => 1_000_000,
    onRotate: (next) => { active = next },
  })

  assert.deepEqual(calls, [1, 2])
  assert.equal(active, 1)
  assert.ok(pool[0].cooldownUntil > 1_000_000)
  assert.equal(result.usage.total_tokens, 10)
})

test('runWithKeyFailover throws LLMError when all keys are exhausted', async () => {
  const makeExhausted = (index) => ({
    index,
    cooldownUntil: 0,
    disabled: false,
    client: {
      chat: {
        completions: {
          create: async () => {
            const err = new Error('Daily token quota exceeded')
            err.status = 429
            throw err
          },
        },
      },
    },
  })

  const pool = [makeExhausted(1), makeExhausted(2)]
  await assert.rejects(
    () => runWithKeyFailover(pool, 0, 'test-model', 100, { model: 'test-model' }, { now: () => 1_000_000 }),
    LLMError,
  )
})
