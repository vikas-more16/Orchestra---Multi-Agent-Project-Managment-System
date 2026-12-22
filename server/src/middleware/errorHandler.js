import { HttpError } from '../utils/HttpError.js'

export function notFound(req, _res, next) {
  next(new HttpError(404, `Route not found: ${req.method} ${req.originalUrl}`))
}

function duplicateKeyError(err) {
  const keys = Object.keys(err.keyPattern ?? {})
  if (keys.includes('email')) {
    const message = 'An account with this email already exists'
    return { status: 409, message, fields: { email: message } }
  }
  if (keys.includes('key') && keys.includes('owner')) {
    const message = 'You already have a project with this key'
    return { status: 409, message, fields: { key: message } }
  }
  const field = keys[0]
  return { status: 409, message: field ? `This ${field} is already in use` : 'This item already exists' }
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err?.code === 11000) {
    const { status, message, fields } = duplicateKeyError(err)
    return res.status(status).json({ message, ...(fields && { fields }) })
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON in the request body' })
  }
  const status = err instanceof HttpError
    ? err.status
    : (typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500)
  if (status === 500) console.error(err)
  res.status(status).json({
    message: status === 500 ? 'Something went wrong' : err.message,
    ...(err.fields && { fields: err.fields }),
  })
}
