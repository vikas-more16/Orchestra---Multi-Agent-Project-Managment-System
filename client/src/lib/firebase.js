import { initializeApp } from 'firebase/app'
import { GoogleAuthProvider, getAuth, signInWithPopup, signOut } from 'firebase/auth'

// FIREBASE_* reaches browser code because vite.config.js lists it in envPrefix.
const config = {
  apiKey: import.meta.env.FIREBASE_API_KEY,
  authDomain: import.meta.env.FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.FIREBASE_PROJECT_ID,
  appId: import.meta.env.FIREBASE_APP_ID,
}
const ENV_NAMES = { apiKey: 'FIREBASE_API_KEY', authDomain: 'FIREBASE_AUTH_DOMAIN', projectId: 'FIREBASE_PROJECT_ID', appId: 'FIREBASE_APP_ID' }

let firebase = null

/**
 * Firebase starts on the first Google sign-in, not when the app loads: a missing or wrong
 * configuration then only affects the Google button instead of crashing every page.
 */
function getFirebase() {
  if (firebase) return firebase
  const missing = Object.keys(config).filter((k) => !config[k]?.trim()).map((k) => ENV_NAMES[k])
  if (missing.length) {
    throw new Error(`Google sign-in is not set up: add ${missing.join(', ')} to client/.env and restart the app.`)
  }
  const auth = getAuth(initializeApp(config))
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  firebase = { auth, provider }
  return firebase
}

const MESSAGES = {
  'auth/invalid-api-key': 'Google sign-in is misconfigured: check FIREBASE_API_KEY in client/.env.',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'Google sign-in is misconfigured: check FIREBASE_API_KEY in client/.env.',
  'auth/popup-blocked': 'Your browser blocked the Google popup. Allow popups and try again.',
  'auth/unauthorized-domain': 'This domain is not authorised for Google sign-in in Firebase.',
  'auth/operation-not-allowed': 'Google sign-in is not enabled for this Firebase project.',
  'auth/network-request-failed': 'Network error while contacting Google. Check your connection.',
}

/** Opens the Google popup and returns a Firebase ID token, or null if the user closed it. */
export async function getGoogleIdToken() {
  try {
    const { auth, provider } = getFirebase()
    const { user } = await signInWithPopup(auth, provider)
    const idToken = await user.getIdToken()
    // Orchestra keeps its own session cookie, so the Firebase session is not needed afterwards.
    await signOut(auth)
    return idToken
  } catch (err) {
    if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return null
    if (!err.code) throw err // our own configuration message
    throw new Error(MESSAGES[err.code] || 'Google sign-in failed. Please try again.', { cause: err })
  }
}
