// Standalone server: serves the built dist/ and the RTSP → HLS relay on a single port.
// Run: node server/index.mjs  (or pnpm start)
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { killAllStreamsSync, relayMiddleware, stopAllStreams } from './relay.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.resolve(__dirname, '..', 'dist')
const HOST = process.env.HOST || process.env.APP_HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || process.env.APP_PORT) || 3000

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(text)
}

async function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed')
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
  }
  catch {
    sendText(res, 400, 'Bad Request')
    return
  }
  if (pathname.endsWith('/'))
    pathname += 'index.html'

  const filePath = path.resolve(DIST_DIR, `.${pathname}`)
  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
    sendText(res, 403, 'Forbidden')
    return
  }

  let target = filePath
  let info = null
  try {
    info = await stat(target)
    if (!info.isFile())
      info = null
  }
  catch {}

  if (!info) {
    // SPA fallback only for paths without an extension; otherwise return a real 404
    if (path.extname(pathname)) {
      sendText(res, 404, 'Not found')
      return
    }
    target = path.join(DIST_DIR, 'index.html')
    try {
      info = await stat(target)
    }
    catch {
      sendText(res, 500, 'Build not found: run pnpm build')
      return
    }
  }

  const ext = path.extname(target).toLowerCase()
  const cacheControl = target.startsWith(path.join(DIST_DIR, 'assets') + path.sep)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': cacheControl,
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(target).pipe(res)
}

const server = createServer((req, res) => {
  relayMiddleware(req, res, () => {
    serveStatic(req, res).catch((err) => {
      console.error('[server]', err)
      if (!res.headersSent)
        sendText(res, 500, 'Internal Server Error')
      else
        res.end()
    })
  })
})

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE')
    console.error(`Port ${PORT} is already in use. Try another one: PORT=3001 node server/index.mjs`)
  else
    console.error(err)
  process.exit(1)
})

server.listen(PORT, HOST, () => {
  console.log(`rtsp-lab: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`)
})

let shuttingDown = false
async function shutdown() {
  if (shuttingDown)
    return
  shuttingDown = true
  server.close()
  await stopAllStreams().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.on('exit', killAllStreamsSync)
