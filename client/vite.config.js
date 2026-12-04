import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // '' loads every variable, so API_PROXY_TARGET is readable here without being exposed to the browser.
  const env = loadEnv(mode, import.meta.dirname, '')
  return {
    // Variables with these prefixes are built into the browser bundle as import.meta.env.*.
    // Only list public values: everything matching ends up in the JavaScript every visitor downloads.
    // API_PROXY_TARGET does not match, so it stays in this file.
    envPrefix: ['VITE_', 'FIREBASE_', 'API_URL'],
    plugins: [
      react(),
      babel({ presets: [reactCompilerPreset()] })
    ],
    server: {
      // Same-origin API calls keep the httpOnly session cookie simple in development.
      proxy: {
        '/api': env.API_PROXY_TARGET || 'http://localhost:5000',
      },
    },
  }
})
