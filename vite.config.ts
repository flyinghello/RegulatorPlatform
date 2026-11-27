import { defineConfig, loadEnv, type Plugin, type Connect, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// Serve only enumerated package assets, never a request-derived filesystem path.
// The same assets are emitted into dist so PDFs need no third-party CDN access.
function pdfSupportAssets(): Plugin {
  const packageRoot = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  const assets = new Map<string, string>()
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    for (const entry of readdirSync(join(packageRoot, directory), { withFileTypes: true })) {
      if (entry.isFile()) assets.set(`pdfjs/${directory}/${entry.name}`, join(packageRoot, directory, entry.name))
    }
  }
  return {
    name: 'pdfjs-local-support-assets',
    generateBundle() {
      for (const [fileName, sourcePath] of assets) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(sourcePath) })
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? ''
        if (!pathname.startsWith('/pdfjs/')) return next()
        const sourcePath = assets.get(pathname.slice(1))
        if (!sourcePath || (req.method !== 'GET' && req.method !== 'HEAD')) {
          res.writeHead(404)
          res.end()
          return
        }
        const contentType = sourcePath.endsWith('.wasm') ? 'application/wasm'
          : sourcePath.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'
        res.setHeader('Content-Type', contentType)
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.end(req.method === 'HEAD' ? undefined : readFileSync(sourcePath))
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const token = env.LLM_WIKI_API_TOKEN?.trim()
  const apiTarget = env.API_TARGET?.trim() || 'http://127.0.0.1:10001'
  const devPort = Number(env.PORT) || 5173
  const proxy: Record<string, ProxyOptions> = {
    // The browser calls the business API through the same development origin.
    // Production must route this path at the HTTPS gateway; Vite is never that gateway.
    '/api': { target: apiTarget, changeOrigin: false },
    '/wiki-api': {
      target: 'http://127.0.0.1:19828',
      changeOrigin: false,
      rewrite: (path: string) => path.replace(/^\/wiki-api/, ''),
      headers: token ? { 'X-LLM-Wiki-Token': token } : {},
      configure(proxyServer) {
        proxyServer.on('proxyRes', (response, request) => {
          // Older LLM Wiki builds overwrite SSE Content-Type with their JSON CORS default.
          // Correct only the known streaming response signature, never ordinary JSON errors.
          if (request.method === 'POST' && /\/api\/v1\/projects\/[^/]+\/chat$/.test(request.url?.split('?')[0] ?? '')
            && response.statusCode === 200 && response.headers['content-type']?.startsWith('application/json')
            && response.headers['x-accel-buffering'] === 'no'
            && response.headers['cache-control']?.includes('no-cache') && response.headers['cache-control']?.includes('no-transform')) {
            response.headers['content-type'] = 'text/event-stream; charset=utf-8'
          }
        })
      },
    },
  }
  const guard: Plugin = {
    name: 'wiki-api-boundary',
    configureServer(server) { server.middlewares.use(checkRequest) },
    configurePreviewServer(server) { server.middlewares.use(checkRequest) },
  }
  const checkRequest: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url?.startsWith('/wiki-api')) return next()
    const path = req.url.split('?')[0]
    const allowed = req.method === 'GET'
      ? /^\/wiki-api\/api\/v1\/(health|projects|projects\/[^/]+\/files\/content)$/.test(path)
      : req.method === 'POST' && /^\/wiki-api\/api\/v1\/projects\/[^/]+\/chat(?:\/[^/]+\/cancel)?$/.test(path)
    const origin = req.headers.origin
    const sameOrigin = !origin || origin === `http://${req.headers.host}`
    if (!allowed || !sameOrigin) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: '此请求不在法规图书馆允许的访问范围内。' }))
      return
    }
    next()
  }
  return {
    plugins: [react(), guard, pdfSupportAssets()],
    server: { host: '0.0.0.0', port: devPort, strictPort: true, proxy },
    preview: { host: '127.0.0.1', proxy },
  }
})
