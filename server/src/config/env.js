const required = ['MONGO_URI', 'JWT_SECRET', 'FIREBASE_PROJECT_ID']
const missing = required.filter((key) => !process.env[key])
if (missing.length) {
  throw new Error(`Missing environment variables: ${missing.join(', ')}`)
}

/**
 * CLIENT_URL is the frontend's address. It may list several, comma-separated (e.g. production and
 * http://localhost:5173); the first is used in links and redirects. Each is reduced to its origin, so
 * "https://app.vercel.app/" works: browsers compare CORS origins exactly, without a trailing slash.
 */
function parseOrigins(value) {
  const origins = value.split(',').map((v) => v.trim()).filter(Boolean).map((v) => {
    try {
      return new URL(v).origin
    } catch {
      throw new Error(`CLIENT_URL contains an invalid URL: "${v}" (expected e.g. https://app.vercel.app)`)
    }
  })
  return [...new Set(origins)]
}
const clientOrigins = parseOrigins(process.env.CLIENT_URL || 'http://localhost:5173')
const smtpPort = Number(process.env.SMTP_PORT) || 587

export const env = {
  port: Number(process.env.PORT) || 5000,
  isProduction: process.env.NODE_ENV === 'production',
  mongoUri: process.env.MONGO_URI,
  clientUrl: clientOrigins[0],
  clientOrigins,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID,
  smtp: {
    host: process.env.SMTP_HOST,
    port: smtpPort,
    // TLS from the first byte on 465 (and 2465, which some providers offer where 465 is blocked);
    // STARTTLS on the others. SMTP_SECURE=true|false overrides it.
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : [465, 2465].includes(smtpPort),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.MAIL_FROM || `Orchestra <${process.env.SMTP_USER}>`,
  },
  github: {
    // OAuth App (github.com/settings/developers). Without it, people connect with a personal access token.
    clientId: process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
    // Must match the OAuth App's "Authorization callback URL". Through the Vite proxy in development.
    callbackUrl: process.env.GITHUB_CALLBACK_URL || `${clientOrigins[0]}/api/github/callback`,
    // Public URL GitHub can reach (e.g. an ngrok tunnel) + /api/github/webhook. Empty: poll instead.
    webhookUrl: process.env.GITHUB_WEBHOOK_URL || '',
    // Minutes between background syncs of linked repositories (0 disables polling).
    syncMinutes: Number(process.env.GITHUB_SYNC_MINUTES ?? 5),
  },
}
