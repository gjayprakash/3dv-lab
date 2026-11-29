import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Resolve @venue/shared from TypeScript source rather than its built output.
 *
 * The package emits CommonJS for the Nest API, and Vite's dev server cannot
 * read named exports out of CJS served from a linked workspace. Pointing at the
 * source sidesteps the interop entirely — Vite compiles the TypeScript itself —
 * and has the side benefit that editing a shared type hot-reloads instead of
 * needing a rebuild first.
 */
const sharedSrc = fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@venue/shared': sharedSrc },
  },
  // pdfjs-dist ships its worker as a separate ESM bundle; it is pulled in with
  // `?url` from the parser, so it must not be pre-bundled as a dependency.
  optimizeDeps: { exclude: ['pdfjs-dist/build/pdf.worker.min.mjs'] },
  server: {
    port: 5178,
    // Proxying keeps the client and API same-origin in development, so the
    // session cookie is sent without CORS or SameSite exemptions.
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      // A shared look is served by the API, not the app, because the card a
      // chat app draws has to be in the HTML before any script runs. In
      // production a rewrite does this; here the dev server does.
      //
      // Anchored, and not the plain prefix '/s': proxy keys match by prefix,
      // so '/s' also swallows '/src/main.tsx' and the dev server stops
      // serving the app at all.
      '^/s/': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => `/api${path}`,
      },
    },
  },
})
