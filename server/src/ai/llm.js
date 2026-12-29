import OpenAI from 'openai'

/**
 * Thin wrapper over any OpenAI-compatible chat API (Groq, OpenRouter, Ollama, OpenAI...).
 * Agents only ever call chatJSON(): a schema-constrained request that returns parsed data.
 */
const splitKeys = (v) => (typeof v === 'string' ? v.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean) : [])

/** Collects API keys from LLM_API_KEYS, LLM_API_KEY (single or comma-separated), and LLM_API_KEY_1..N. */
export function parseApiKeys(env = process.env) {
  const numbered = Object.keys(env)
    .filter((k) => /^LLM_API_KEY_\d+$/.test(k))
    .sort((a, b) => Number(a.slice(12)) - Number(b.slice(12)))
    .flatMap((k) => splitKeys(env[k]))
  const all = [...splitKeys(env.LLM_API_KEYS), ...splitKeys(env.LLM_API_KEY), ...numbered]
  return [...new Set(all)]
}

const apiKeys = parseApiKeys(process.env)
const config = {
  baseURL: process.env.LLM_BASE_URL,
  apiKeys,
  models: {
    planner: process.env.LLM_MODEL_PLANNER || 'openai/gpt-oss-120b',
    fast: process.env.LLM_MODEL_FAST || process.env.LLM_MODEL_PLANNER || 'openai/gpt-oss-20b',
  },
  tpmLimit: Number(process.env.LLM_TPM_LIMIT ?? 8000),
}

export const llmConfigured = Boolean(config.apiKeys.length || config.baseURL?.includes('localhost'))
export const llmModels = config.models

/** What the Agents page shows about the connection. Never the API key. */
export const llmSettings = {
  provider: (() => {
    try { return config.baseURL ? new URL(config.baseURL).host : 'api.openai.com' } catch { return 'invalid LLM_BASE_URL' }
  })(),
  tokensPerMinute: config.tpmLimit,
  apiKeysConfigured: config.apiKeys.length,
}

const poolKeys = config.apiKeys.length ? config.apiKeys : (config.baseURL?.includes('localhost') ? ['not-needed'] : [])
const keyPool = poolKeys.map((apiKey, i) => ({
  index: i + 1,
  client: new OpenAI({ baseURL: config.baseURL, apiKey, maxRetries: 2, timeout: 180_000 }),
  cooldownUntil: 0,
  disabled: false,
}))
let activeKeyIndex = 0

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const estimateTokens = (text) => Math.ceil(text.length / 3.5)

/**
 * Keeps each model under its tokens-per-minute budget so a long planning run paces itself
 * instead of hammering the provider with requests that will be rejected.
 */
class TokenBudget {
  constructor(limit) {
    this.limit = limit
    this.window = [] // { at, tokens }
    this.queue = Promise.resolve()
  }

  /** Serialises calls per model and waits until `estimate` tokens fit in the last 60 seconds. */
  run(estimate, fn) {
    const job = this.queue.then(async () => {
      if (this.limit > 0) {
        for (;;) {
          const now = Date.now()
          this.window = this.window.filter((e) => now - e.at < 60_000)
          const used = this.window.reduce((sum, e) => sum + e.tokens, 0)
          if (this.window.length === 0 || used + estimate <= this.limit) break
          await sleep(60_000 - (now - this.window[0].at) + 250)
        }
      }
      const entry = { at: Date.now(), tokens: estimate }
      this.window.push(entry)
      const result = await fn()
      entry.tokens = result.usage?.total_tokens ?? estimate
      return result
    })
    this.queue = job.catch(() => {})
    return job
  }
}

const budgets = new Map()
const budgetFor = (keyIndex, model) => {
  const id = `${keyIndex}:${model}`
  if (!budgets.has(id)) budgets.set(id, new TokenBudget(config.tpmLimit))
  return budgets.get(id)
}

export class LLMError extends Error {}

function isKeyExhaustedError(err) {
  if ([401, 402, 403, 429].includes(err?.status)) return true
  return /rate.?limit|quota|exceeded|insufficient_quota|tokens per day|requests per day|limit reached/i.test(err?.message || '')
}

function cooldownMsFor(err) {
  if (err?.status === 401 || err?.status === 403) return 24 * 60 * 60_000 // invalid/revoked key
  const retryAfter = Number(err?.headers?.['retry-after'])
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, 15 * 60_000)
  if (/per day|tpd|rpd|daily|quota|insufficient_quota/i.test(err?.message || '') || err?.status === 402) return 15 * 60_000
  return 65_000
}

/**
 * Executes a completion request using the key pool, automatically failing over to the next
 * available API key if the current key hits a rate limit, quota, or auth error.
 */
export async function runWithKeyFailover(pool, startIdx, model, estimate, request, { now = Date.now, onRotate } = {}) {
  if (!pool.length) throw new LLMError('No LLM is configured. Set LLM_BASE_URL and LLM_API_KEY (or LLM_API_KEYS) in server/.env.')
  let lastError
  for (let offset = 0; offset < pool.length; offset++) {
    const idx = (startIdx + offset) % pool.length
    const entry = pool[idx]
    if (entry.disabled || entry.cooldownUntil > now()) continue
    try {
      const completion = await budgetFor(entry.index, model).run(estimate, () => entry.client.chat.completions.create(request))
      onRotate?.(idx)
      return completion
    } catch (err) {
      lastError = err
      if (!isKeyExhaustedError(err)) throw err
      if (err?.status === 401 || err?.status === 403) entry.disabled = true
      else entry.cooldownUntil = now() + cooldownMsFor(err)
      onRotate?.((idx + 1) % pool.length)
      console.warn(`[llm] API key #${entry.index} exhausted/rejected (${err.status ?? 'limit'}); switching to next key.`)
    }
  }
  throw new LLMError(`All ${pool.length} configured LLM API key(s) are currently exhausted or unavailable: ${lastError?.message ?? 'rate limit reached'}`)
}

/**
 * Sends a schema-constrained chat request and returns { data, usage }.
 * @param {'planner'|'fast'} tier which configured model to use
 */
export async function chatJSON({ tier = 'planner', system, user, schemaName, schema, maxTokens = 4000, reasoning = 'medium' }) {
  if (!keyPool.length) throw new LLMError('No LLM is configured. Set LLM_BASE_URL and LLM_API_KEY (or LLM_API_KEYS) in server/.env.')
  const other = tier === 'planner' ? 'fast' : 'planner'
  // Models occasionally emit output the provider cannot parse against the schema. Retry once,
  // then try the other model, then fall back to plain JSON mode validated in code.
  const attempts = [
    { tier, strict: true },
    { tier, strict: true },
    ...(config.models[other] !== config.models[tier] ? [{ tier: other, strict: true }] : []),
    { tier, strict: false },
  ]
  let maxOut = maxTokens
  let lastError
  for (const attempt of attempts) {
    const model = config.models[attempt.tier]
    const request = {
      model,
      temperature: 0.2,
      max_tokens: maxOut,
      messages: [
        { role: 'system', content: attempt.strict ? system : `${system}\n\nReply with a single JSON object that matches this JSON Schema exactly:\n${JSON.stringify(schema)}` },
        { role: 'user', content: user },
      ],
      response_format: attempt.strict
        ? { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } }
        : { type: 'json_object' },
      // gpt-oss models spend output tokens on reasoning; keep it proportionate to the task.
      ...(model.includes('gpt-oss') && { reasoning_effort: reasoning }),
    }
    const estimate = estimateTokens(request.messages[0].content + user) + Math.min(maxOut, 3000)
    let completion
    try {
      completion = await runWithKeyFailover(keyPool, activeKeyIndex, model, estimate, request, {
        onRotate: (nextIdx) => { activeKeyIndex = nextIdx },
      })
    } catch (err) {
      lastError = err
      if (err instanceof LLMError) throw err
      // 413 = request/TPM limit exceeded for this model: trim max_tokens slightly and try next attempt (e.g. fast model).
      if (err.status === 413) {
        maxOut = Math.max(2500, Math.floor(maxOut * 0.75))
        continue
      }
      // 400 = the provider rejected the generation (e.g. schema parse failure): try the next attempt.
      if (err.status && err.status !== 400 && err.status < 500) throw new LLMError(`LLM request failed: ${err.message}`)
      continue
    }
    const choice = completion.choices[0]
    if (choice.finish_reason === 'length') {
      maxOut = Math.min(maxOut * 2, 16_000)
      lastError = new LLMError('The model ran out of output tokens')
      continue
    }
    try {
      const data = JSON.parse(choice.message.content)
      if (!attempt.strict) assertShape(data, schema)
      return { data, usage: completion.usage?.total_tokens ?? 0 }
    } catch (err) {
      lastError = new LLMError(`The model returned invalid JSON (${err.message})`)
    }
  }
  throw new LLMError(`LLM call failed after ${attempts.length} attempts: ${lastError?.message ?? 'unknown error'}`)
}

/** Minimal structural check for non-strict replies: required keys present with the right basic types. */
function assertShape(value, schema, path = '$') {
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
  if (schema.type === 'object') {
    if (type !== 'object') throw new Error(`${path} should be an object`)
    for (const key of schema.required ?? []) {
      if (!(key in value)) throw new Error(`${path}.${key} is missing`)
      assertShape(value[key], schema.properties[key], `${path}.${key}`)
    }
  } else if (schema.type === 'array') {
    if (type !== 'array') throw new Error(`${path} should be an array`)
    value.forEach((v, i) => assertShape(v, schema.items, `${path}[${i}]`))
  } else if (schema.type === 'string') {
    if (type !== 'string') throw new Error(`${path} should be a string`)
    if (schema.enum && !schema.enum.includes(value)) throw new Error(`${path} must be one of ${schema.enum.join(', ')}`)
  } else if (schema.type === 'number' && type !== 'number') {
    throw new Error(`${path} should be a number`)
  } else if (schema.type === 'boolean' && type !== 'boolean') {
    throw new Error(`${path} should be a boolean`)
  }
}

// ---- JSON-schema helpers (strict mode needs every property listed as required) ----

export const str = (description) => ({ type: 'string', ...(description && { description }) })
export const num = (description) => ({ type: 'number', ...(description && { description }) })
export const bool = (description) => ({ type: 'boolean', ...(description && { description }) })
export const arr = (items, description) => ({ type: 'array', items, ...(description && { description }) })
export const oneOf = (values, description) => ({ type: 'string', enum: values, ...(description && { description }) })
export const obj = (properties) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})
