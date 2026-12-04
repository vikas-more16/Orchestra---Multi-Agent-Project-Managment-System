export class ApiError extends Error {
  constructor(status, message, fields) {
    super(message)
    this.status = status
    this.fields = fields ?? {}
  }
}

/**
 * Where the backend lives, from VITE_API_URL in client/.env (e.g. https://api.example.com).
 * Empty means the app's own origin: in development the Vite server forwards /api to the backend.
 */
const API_ORIGIN = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
export const API_BASE = `${API_ORIGIN}/api`

/** Full URL of an API path, for links the browser opens itself (file downloads, the GitHub sign-in redirect). */
export const apiUrl = (path) => `${API_BASE}${path}`

/** JSON by default; pass a FormData body for file uploads (the browser sets the multipart boundary). */
export async function api(path, { method = 'GET', body } = {}) {
  const isForm = body instanceof FormData
  const res = await fetch(apiUrl(path), {
    method,
    credentials: 'include',
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body && !isForm ? JSON.stringify(body) : body,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(res.status, data.message || 'Unable to reach the server', data.fields)
  }
  return data
}
